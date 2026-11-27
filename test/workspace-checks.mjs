import assert from "node:assert/strict";
export async function checkWorkspace({
  t,
  call,
  platform,
  atlas,
  birch,
  reader,
  basic,
  team,
}) {
  const keys = [
    "activity",
    "bookmarks",
    "members",
    "milestones",
    "notes",
    "projects",
    "tasks",
  ];
  const flag = (plan, key, enabled) =>
    call(
      "PUT",
      "/plans/" + plan + "/features/" + key,
      platform,
      { enabled },
      200,
    );
  await t.test(
    "dashboard reports are limited to the tenant admin and enabled modules",
    async () => {
      const path = "/workspace-report";
      await call("GET", path, reader, undefined, 403);
      await call("GET", path, platform, undefined, 403);
      const atlasReport = await call("GET", path, atlas, undefined, 200);
      const birchReport = await call("GET", path, birch, undefined, 200);
      assert.equal(atlasReport.totals.members, 2);
      assert.equal(birchReport.totals.members, 1);
      assert.equal(birchReport.totals.milestones, undefined);
      assert.equal(birchReport.activity, null);
      assert.ok(atlasReport.activity.length <= 5);
      assert.ok(
        (await call("GET", "/activity?limit=100", atlas, undefined, 200)).some(
          (event) => event.module === "notes",
        ),
      );
      await flag(team, "notes", false);
      const updated = await call("GET", path, atlas, undefined, 200);
      assert.equal(updated.totals.notes, undefined);
      assert.ok(updated.activity.every((event) => event.module !== "notes"));
      await flag(team, "notes", true);
      const tenants = await call("GET", "/tenants", platform, undefined, 200);
      assert.ok(
        tenants.every((tenant) =>
          Number.isFinite(Date.parse(tenant.createdAt)),
        ),
      );
    },
  );
  await t.test(
    "seven independent plan flags and role gates apply to existing tokens",
    async () => {
      const plans = await call("GET", "/plans", platform, undefined, 200);
      assert.deepEqual(
        plans
          .find((p) => p.id === team)
          .features.map((f) => f.key)
          .sort(),
        keys,
      );
      for (const key of keys) {
        await call("GET", "/" + key, atlas, undefined, 200);
        await call("GET", "/" + key, platform, undefined, 403);
        await flag(team, key, false);
        assert.equal(
          (await call("GET", "/" + key, atlas, undefined, 403)).error.code,
          "FEATURE_DISABLED",
        );
        await flag(team, key, true);
      }
      await call("GET", "/activity", reader, undefined, 403);
      for (const key of ["members", "tasks", "notes"])
        await call("GET", "/" + key, birch, undefined, 200);
      for (const key of ["milestones", "bookmarks", "activity"])
        await call("GET", "/" + key, birch, undefined, 403);
    },
  );
  await t.test(
    "tasks, authorship and directory are tenant-scoped",
    async () => {
      const task = await call(
        "POST",
        "/tasks",
        atlas,
        { title: "Approve launch" },
        201,
      );
      await call("POST", "/tasks", reader, { title: "Restricted" }, 403);
      await call("DELETE", "/tasks/" + task.id, reader, undefined, 403);
      assert.equal(
        (await call("PATCH", "/tasks/" + task.id, reader, { done: true }, 200))
          .done,
        true,
      );
      await call("PATCH", "/tasks/" + task.id, birch, { done: false }, 404);
      await call("DELETE", "/tasks/" + task.id, birch, undefined, 404);
      assert.ok(
        !(await call("GET", "/tasks", birch, undefined, 200)).some(
          (r) => r.id === task.id,
        ),
      );
      const note = await call(
        "POST",
        "/notes",
        reader,
        { body: "Ready for review" },
        201,
      );
      const adminNote = await call(
        "POST",
        "/notes",
        atlas,
        { body: "Admin note" },
        201,
      );
      await call("DELETE", "/notes/" + adminNote.id, reader, undefined, 404);
      await call("DELETE", "/notes/" + note.id, birch, undefined, 404);
      await call(
        "POST",
        "/notes",
        reader,
        { body: "spoof", authorId: adminNote.authorId },
        400,
      );
      assert.ok(
        !(await call("GET", "/notes", birch, undefined, 200)).some(
          (r) => r.id === note.id,
        ),
      );
      await call("DELETE", "/notes/" + note.id, reader, undefined, 204);
      await call("DELETE", "/notes/" + adminNote.id, atlas, undefined, 204);
      const members = await call("GET", "/members", birch, undefined, 200);
      assert.deepEqual(
        members.map((u) => u.email),
        ["admin@birch.example"],
      );
      assert.deepEqual(Object.keys(members[0]).sort(), ["email", "id", "role"]);
    },
  );
  await t.test(
    "milestones, safe bookmarks and activity respect plan, role and tenant",
    async () => {
      for (const key of ["milestones", "bookmarks", "activity"])
        await flag(basic, key, true);
      const date = { title: "Release", dueDate: "2027-01-15" },
        link = { title: "Documentation", url: "https://example.org/docs" };
      await call("POST", "/milestones", reader, date, 403);
      await call("POST", "/bookmarks", reader, link, 403);
      await call(
        "POST",
        "/milestones",
        atlas,
        { ...date, dueDate: "2027-02-30" },
        400,
      );
      await call(
        "POST",
        "/bookmarks",
        atlas,
        { ...link, url: "javascript:void(0)" },
        400,
      );
      const eventsBefore = (
        await call("GET", "/activity", birch, undefined, 200)
      ).map((e) => e.id);
      for (const [key, input] of [
        ["milestones", date],
        ["bookmarks", link],
      ]) {
        const item = await call("POST", "/" + key, atlas, input, 201);
        assert.ok(
          (await call("GET", "/" + key, reader, undefined, 200)).some(
            (r) => r.id === item.id,
          ),
        );
        assert.ok(
          !(await call("GET", "/" + key, birch, undefined, 200)).some(
            (r) => r.id === item.id,
          ),
        );
        await call("DELETE", "/" + key + "/" + item.id, birch, undefined, 404);
        await call("DELETE", "/" + key + "/" + item.id, atlas, undefined, 204);
      }
      assert.deepEqual(
        (await call("GET", "/activity", birch, undefined, 200)).map(
          (e) => e.id,
        ),
        eventsBefore,
      );
      assert.ok(
        (await call("GET", "/activity", atlas, undefined, 200)).some(
          (e) => e.module === "bookmarks" && e.action === "deleted",
        ),
      );
      await flag(team, "bookmarks", false);
      assert.ok(
        !(await call("GET", "/activity", atlas, undefined, 200)).some(
          (e) => e.module === "bookmarks",
        ),
      );
      await flag(team, "bookmarks", true);
      for (const key of ["milestones", "bookmarks", "activity"])
        await flag(basic, key, false);
    },
  );
}
