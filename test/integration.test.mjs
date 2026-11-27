import { checkWorkspace } from "./workspace-checks.mjs";
import { checkFiveWorkspaces } from "./five-workspaces.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import pg from "pg";
import jwt from "jsonwebtoken";
import { createApp } from "../dist/app.js";
import { migrate, seed, demoUsers } from "../dist/db/setup.js";

test("real PostgreSQL and HTTP assessment workflow", async (t) => {
  process.env.NODE_ENV = "test";
  const connectionString =
    process.env.TEST_DATABASE_URL || process.env.DATABASE_URL;
  assert.ok(connectionString, "Set TEST_DATABASE_URL or DATABASE_URL");
  const schema = "test_" + randomUUID().replaceAll("-", "");
  const manager = new pg.Pool({ connectionString });
  await manager.query("CREATE SCHEMA " + schema);
  const pool = new pg.Pool({
    connectionString,
    options: "-c search_path=" + schema,
  });
  const secret = randomUUID();
  const env = Object.fromEntries(
    demoUsers.map((user) => [user.passwordKey, randomUUID()]),
  );
  let server;
  t.after(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await pool.end();
    try {
      await manager.query("DROP SCHEMA " + schema + " CASCADE");
    } finally {
      await manager.end();
    }
  });
  await t.test("migration and seed are repeatable", async () => {
    await migrate(pool);
    await migrate(pool);
    await seed(pool, env);
    await seed(pool, env);
    for (const [table, count] of [
      ["users", 4],
      ["projects", 2],
      ["tenants", 2],
      ["plans", 2],
    ]) {
      assert.equal(
        (await pool.query("SELECT count(*)::int AS n FROM " + table)).rows[0].n,
        count,
      );
    }
  });
  server = createApp(pool, secret, "http://localhost:5173").listen(
    0,
    "127.0.0.1",
  );
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  async function call(method, path, token, body, expected) {
    const response = await fetch(base + "/api/v1" + path, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token ? { authorization: "Bearer " + token } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = response.status === 204 ? null : await response.json();
    assert.equal(
      response.status,
      expected,
      method + " " + path + " " + JSON.stringify(data?.error),
    );
    return data;
  }
  const tokens = await Promise.all(
    demoUsers.map(
      async (user) =>
        (
          await call(
            "POST",
            "/auth/login",
            null,
            { email: user.email, password: env[user.passwordKey] },
            200,
          )
        ).token,
    ),
  );
  const [platform, atlas, birch, reader] = tokens;
  const tenants = await call("GET", "/tenants", platform, undefined, 200);
  const atlasTenant = tenants.find((t) => t.slug === "atlas");
  const basic = tenants.find((t) => t.slug === "birch").planId;
  const team = atlasTenant.planId;
  async function toggle(plan, enabled) {
    await call(
      "PUT",
      "/plans/" + plan + "/features/projects",
      platform,
      { enabled },
      200,
    );
  }

  await t.test("JWT verification and role boundaries", async () => {
    await call(
      "POST",
      "/auth/login",
      null,
      { email: demoUsers[0].email, password: "wrong" },
      401,
    );
    await call("GET", "/me", null, undefined, 401);
    const expired = jwt.sign(
      { sub: (await call("GET", "/me", atlas, undefined, 200)).id },
      secret,
      { expiresIn: -1, issuer: "tenant-desk-api", audience: "tenant-desk" },
    );
    await call("GET", "/me", expired, undefined, 401);
    await call("GET", "/me", "invalid", undefined, 401);
    await call("GET", "/plans", atlas, undefined, 403);
    await call(
      "PUT",
      "/plans/" + basic + "/features/projects",
      atlas,
      { enabled: true },
      403,
    );
    await call("GET", "/projects", platform, undefined, 403);
    const rows = await call("GET", "/projects", reader, undefined, 200);
    await call("POST", "/projects", reader, { title: "denied" }, 403);
    await call(
      "PATCH",
      "/projects/" + rows[0].id,
      reader,
      { title: "denied" },
      403,
    );
    await call("DELETE", "/projects/" + rows[0].id, reader, undefined, 403);
  });
  await t.test(
    "existing token sees current feature and plan assignment",
    async () => {
      await call("GET", "/projects", birch, undefined, 403);
      await toggle(basic, true);
      await toggle(basic, true);
      await call("GET", "/projects", birch, undefined, 200);
      await toggle(basic, false);
      await call(
        "PATCH",
        "/tenants/" + atlasTenant.id + "/plan",
        platform,
        { planId: basic },
        200,
      );
      assert.equal(
        (await call("GET", "/me", atlas, undefined, 200)).planId,
        basic,
      );
      await call("GET", "/projects", atlas, undefined, 403);
      await call(
        "PATCH",
        "/tenants/" + atlasTenant.id + "/plan",
        platform,
        { planId: team },
        200,
      );
      await call("GET", "/projects", atlas, undefined, 200);
    },
  );
  await t.test(
    "scope protects lists, detail, update, delete and create ownership",
    async () => {
      await toggle(basic, true);
      const project = await call(
        "POST",
        "/projects",
        atlas,
        { title: "First review" },
        201,
      );
      const path = "/projects/" + project.id;
      const birchList = await call("GET", "/projects", birch, undefined, 200);
      assert.equal(birchList.length, 1);
      assert.equal(
        (
          await call(
            "GET",
            "/projects/" + birchList[0].id,
            birch,
            undefined,
            200,
          )
        ).title,
        "Review hosting renewal",
      );
      const unknown = await call(
        "GET",
        "/projects/" + randomUUID(),
        birch,
        undefined,
        404,
      );
      assert.deepEqual(await call("GET", path, birch, undefined, 404), unknown);
      await call("PATCH", path, birch, { title: "foreign" }, 404);
      await call("DELETE", path, birch, undefined, 404);
      assert.equal(
        (await call("GET", path, atlas, undefined, 200)).title,
        "First review",
      );
      await call(
        "POST",
        "/projects",
        atlas,
        { title: "invalid", tenantId: atlasTenant.id },
        400,
      );
      await call("PATCH", path, atlas, { title: "Renamed" }, 200);
      await call("DELETE", path, atlas, undefined, 204);
      await call("GET", path, atlas, undefined, 404);
    },
  );
  await t.test(
    "validation, plan management and repeat seed preserve policy",
    async () => {
      await call("GET", "/projects?limit=101", atlas, undefined, 400);
      await call("GET", "/projects/invalid", atlas, undefined, 400);
      await call("POST", "/projects", atlas, { title: "  " }, 400);
      const plan = await call(
        "POST",
        "/plans",
        platform,
        { name: "Trial" },
        201,
      );
      await call("POST", "/plans", platform, { name: "Trial" }, 409);
      assert.equal(
        (await call("GET", "/plans", platform, undefined, 200)).find(
          (p) => p.id === plan.id,
        ).features[0].enabled,
        false,
      );
      await call(
        "PUT",
        "/plans/" + plan.id + "/features/unknown",
        platform,
        { enabled: true },
        404,
      );
      await call(
        "PATCH",
        "/tenants/" + atlasTenant.id + "/plan",
        platform,
        { planId: randomUUID() },
        404,
      );
      await seed(pool, env);
      assert.equal(
        (await call("GET", "/me", birch, undefined, 200)).features.includes(
          "projects",
        ),
        true,
      );
    },
  );
  await checkWorkspace({
    t,
    call,
    platform,
    atlas,
    birch,
    reader,
    basic,
    team,
  });
  await checkFiveWorkspaces({
    t,
    call,
    platform,
    atlas,
    birch,
    basic,
    team,
  });
  await t.test("API documentation and health are accessible", async () => {
    assert.equal((await (await fetch(base + "/health")).json()).status, "ok");
    assert.equal((await fetch(base + "/docs/")).status, 200);
    assert.ok(
      (await (await fetch(base + "/openapi.json")).json()).paths[
        "/api/v1/projects/{id}"
      ].patch,
    );
    assert.ok(
      (await (await fetch(base + "/openapi.json")).json()).paths[
        "/api/v1/tenants"
      ].post,
    );
  });
});
