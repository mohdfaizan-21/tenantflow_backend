import { randomBytes } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import pg from "pg";
import { hashPassword } from "../dist/passwords.js";

const connectionString = process.env.DATABASE_URL;
const statePath = new URL("./.perf-state.json", import.meta.url);
const slugs = Array.from({ length: 5 }, (_, index) =>
  "perf-workspace-" + (index + 1),
);
const planName = "Tenant Desk Performance Test";
const platformEmail = "perf-platform@tenantdesk.test";

if (!connectionString) throw Error("DATABASE_URL is required.");
const databaseHost = new URL(connectionString).hostname;
if (!new Set(["localhost", "127.0.0.1", "[::1]"]).has(databaseHost))
  throw Error("Performance fixtures are restricted to a local PostgreSQL host.");
if (process.env.PERF_ALLOW_LOCAL !== "1")
  throw Error("Set PERF_ALLOW_LOCAL=1 to confirm local fixture setup or cleanup.");

const pool = new pg.Pool({ connectionString, max: 2 });

async function removeFixtures(client) {
  const tenantIds = (
    await client.query("SELECT id FROM tenants WHERE slug=ANY($1::text[])", [
      slugs,
    ])
  ).rows.map((row) => row.id);
  if (tenantIds.length) {
    for (const table of [
      "bookmarks",
      "milestones",
      "notes",
      "tasks",
      "projects",
    ])
      await client.query(
        "DELETE FROM " + table + " WHERE tenant_id=ANY($1::uuid[])",
        [tenantIds],
      );
    // Resource DELETE triggers append activity, so activity must be removed last.
    await client.query(
      "DELETE FROM activity WHERE tenant_id=ANY($1::uuid[])",
      [tenantIds],
    );
    await client.query(
      "DELETE FROM users WHERE tenant_id=ANY($1::uuid[])",
      [tenantIds],
    );
    await client.query("DELETE FROM tenants WHERE id=ANY($1::uuid[])", [
      tenantIds,
    ]);
  }
  await client.query("DELETE FROM users WHERE email=$1 AND tenant_id IS NULL", [
    platformEmail,
  ]);
  const plan = await client.query("SELECT id FROM plans WHERE name=$1", [
    planName,
  ]);
  if (plan.rows[0]) {
    await client.query("DELETE FROM plan_features WHERE plan_id=$1", [
      plan.rows[0].id,
    ]);
    await client.query("DELETE FROM plans WHERE id=$1", [plan.rows[0].id]);
  }
}

async function setup() {
  const password = "Perf-" + randomBytes(18).toString("base64url");
  const passwordHash = await hashPassword(password);
  const client = await pool.connect();
  const accounts = [];
  try {
    await client.query("BEGIN");
    await removeFixtures(client);
    const plan = (
      await client.query(
        "INSERT INTO plans(name) VALUES ($1) RETURNING id,name",
        [planName],
      )
    ).rows[0];
    await client.query(
      "INSERT INTO plan_features(plan_id,feature_key,enabled) SELECT $1,key,true FROM features",
      [plan.id],
    );
    await client.query(
      "INSERT INTO users(email,password_hash,role,tenant_id) VALUES ($1,$2,'super_admin',NULL)",
      [platformEmail, passwordHash],
    );
    for (const [index, slug] of slugs.entries()) {
      const tenant = (
        await client.query(
          "INSERT INTO tenants(name,slug,plan_id) VALUES ($1,$2,$3) RETURNING id,name,slug",
          ["Performance Workspace " + (index + 1), slug, plan.id],
        )
      ).rows[0];
      const adminEmail = "perf-admin-" + (index + 1) + "@tenantdesk.test";
      const userEmail = "perf-user-" + (index + 1) + "@tenantdesk.test";
      const admin = (
        await client.query(
          "INSERT INTO users(email,password_hash,role,tenant_id) VALUES ($1,$2,'tenant_admin',$3) RETURNING id",
          [adminEmail, passwordHash, tenant.id],
        )
      ).rows[0];
      await client.query(
        "INSERT INTO users(email,password_hash,role,tenant_id) VALUES ($1,$2,'tenant_user',$3)",
        [userEmail, passwordHash, tenant.id],
      );
      await client.query(
        "INSERT INTO projects(tenant_id,title,created_at,updated_at) SELECT $1,'Performance project '||n,now()-(n||' minutes')::interval,now() FROM generate_series(1,200) n",
        [tenant.id],
      );
      await client.query(
        "INSERT INTO tasks(tenant_id,title,done,created_at) SELECT $1,'Performance task '||n,n%3=0,now()-(n||' minutes')::interval FROM generate_series(1,200) n",
        [tenant.id],
      );
      await client.query(
        "INSERT INTO notes(tenant_id,author_id,body,created_at) SELECT $1,$2,'Performance note '||n,now()-(n||' minutes')::interval FROM generate_series(1,200) n",
        [tenant.id, admin.id],
      );
      await client.query(
        "INSERT INTO milestones(tenant_id,title,due_date) SELECT $1,'Performance milestone '||n,current_date+n FROM generate_series(1,50) n",
        [tenant.id],
      );
      await client.query(
        "INSERT INTO bookmarks(tenant_id,title,url) SELECT $1,'Performance bookmark '||n,'https://example.test/'||n FROM generate_series(1,50) n",
        [tenant.id],
      );
      accounts.push(
        { email: adminEmail, password, role: "tenant_admin", tenant: slug },
        { email: userEmail, password, role: "tenant_user", tenant: slug },
      );
    }
    await client.query("COMMIT");
    await mkdir(new URL("./results/", import.meta.url), { recursive: true });
    await writeFile(
      statePath,
      JSON.stringify(
        {
          baseUrl: process.env.PERF_BASE_URL ?? "http://127.0.0.1:4000",
          platform: { email: platformEmail, password, role: "super_admin" },
          accounts,
          dataShape: {
            tenants: 5,
            usersPerTenant: 2,
            projectsPerTenant: 200,
            tasksPerTenant: 200,
            notesPerTenant: 200,
            milestonesPerTenant: 50,
            bookmarksPerTenant: 50,
          },
        },
        null,
        2,
      ),
      { mode: 0o600 },
    );
    console.log("Performance fixtures ready: 5 isolated workspaces and 10 tenant accounts.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function cleanup() {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await removeFixtures(client);
    await client.query("COMMIT");
    await rm(statePath, { force: true });
    console.log("Performance fixtures removed.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

try {
  if (process.argv[2] === "setup") await setup();
  else if (process.argv[2] === "cleanup") await cleanup();
  else throw Error("Use fixtures.mjs setup or cleanup.");
} finally {
  await pool.end();
}
