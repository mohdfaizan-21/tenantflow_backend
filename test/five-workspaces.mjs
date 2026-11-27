import assert from "node:assert/strict";

export async function checkFiveWorkspaces({
  t,
  call,
  platform,
  atlas,
  birch,
  basic,
  team,
}) {
  await t.test(
    "five workspaces complete all module flows without cross-tenant access",
    async () => {
      const planSnapshot = await call(
        "GET",
        "/plans",
        platform,
        undefined,
        200,
      );
      const enabled = (planId, key, value) =>
        call(
          "PUT",
          "/plans/" + planId + "/features/" + key,
          platform,
          { enabled: value },
          200,
        );
      const modules = [
        "activity",
        "bookmarks",
        "members",
        "milestones",
        "notes",
        "projects",
        "tasks",
      ];
      for (const planId of [basic, team])
        for (const module of modules) await enabled(planId, module, true);

      const workspaces = [
        {
          name: "Cedar Health",
          slug: "cedar-health",
          planId: team,
          adminEmail: "admin@cedar.test",
          adminPassword: "Cedar-demo-2026!",
        },
        {
          name: "Delta Works",
          slug: "delta-works",
          planId: basic,
          adminEmail: "admin@delta.test",
          adminPassword: "Delta-demo-2026!",
        },
        {
          name: "Ember Studio",
          slug: "ember-studio",
          planId: team,
          adminEmail: "admin@ember.test",
          adminPassword: "Ember-demo-2026!",
        },
      ];

      await call(
        "POST",
        "/tenants",
        platform,
        {
          ...workspaces[0],
          slug: "rollback-check",
          adminEmail: "admin@atlas.example",
        },
        409,
      );
      assert.equal(
        (await call("GET", "/tenants", platform, undefined, 200)).some(
          (workspace) => workspace.slug === "rollback-check",
        ),
        false,
        "failed onboarding must roll back its tenant",
      );

      for (const workspace of workspaces) {
        const created = await call(
          "POST",
          "/tenants",
          platform,
          workspace,
          201,
        );
        assert.equal(created.slug, workspace.slug);
        assert.ok(Number.isFinite(Date.parse(created.createdAt)));
      }
      assert.equal(
        (await call("GET", "/tenants", platform, undefined, 200)).length,
        5,
      );

      const newTokens = [];
      for (const workspace of workspaces) {
        newTokens.push(
          (
            await call(
              "POST",
              "/auth/login",
              null,
              {
                email: workspace.adminEmail,
                password: workspace.adminPassword,
              },
              200,
            )
          ).token,
        );
      }
      const actors = [atlas, birch, ...newTokens];
      const records = [];
      for (const [index, token] of actors.entries()) {
        const label = "Workspace " + (index + 1);
        const project = await call(
          "POST",
          "/projects",
          token,
          { title: label + " project" },
          201,
        );
        await call(
          "PATCH",
          "/projects/" + project.id,
          token,
          { title: label + " project updated" },
          200,
        );
        const task = await call(
          "POST",
          "/tasks",
          token,
          { title: label + " task" },
          201,
        );
        await call(
          "PATCH",
          "/tasks/" + task.id,
          token,
          { done: true },
          200,
        );
        const note = await call(
          "POST",
          "/notes",
          token,
          { body: label + " note" },
          201,
        );
        const milestone = await call(
          "POST",
          "/milestones",
          token,
          { title: label + " release", dueDate: "2027-01-15" },
          201,
        );
        const bookmark = await call(
          "POST",
          "/bookmarks",
          token,
          { title: label + " handbook", url: "https://example.org/handbook" },
          201,
        );
        assert.equal(
          (await call("GET", "/members", token, undefined, 200)).length > 0,
          true,
        );
        assert.equal(
          (await call("GET", "/workspace-report", token, undefined, 200))
            .tasks.total > 0,
          true,
        );
        assert.equal(
          (await call("GET", "/activity", token, undefined, 200)).length > 0,
          true,
        );
        records.push({ project, task, note, milestone, bookmark });
      }

      for (const [index, own] of records.entries()) {
        const foreign = actors[(index + 1) % actors.length];
        await call(
          "GET",
          "/projects/" + own.project.id,
          foreign,
          undefined,
          404,
        );
        for (const [module, record] of [
          ["tasks", own.task],
          ["notes", own.note],
          ["milestones", own.milestone],
          ["bookmarks", own.bookmark],
        ])
          await call(
            "DELETE",
            "/" + module + "/" + record.id,
            foreign,
            undefined,
            404,
          );
        assert.equal(
          (await call("GET", "/projects", foreign, undefined, 200)).some(
            (project) => project.id === own.project.id,
          ),
          false,
        );
      }

      for (const [index, own] of records.entries()) {
        const token = actors[index];
        await call("DELETE", "/tasks/" + own.task.id, token, undefined, 204);
        await call("DELETE", "/notes/" + own.note.id, token, undefined, 204);
        await call(
          "DELETE",
          "/milestones/" + own.milestone.id,
          token,
          undefined,
          204,
        );
        await call(
          "DELETE",
          "/bookmarks/" + own.bookmark.id,
          token,
          undefined,
          204,
        );
        await call(
          "DELETE",
          "/projects/" + own.project.id,
          token,
          undefined,
          204,
        );
      }

      for (const plan of planSnapshot)
        for (const feature of plan.features)
          await enabled(plan.id, feature.key, feature.enabled);
    },
  );
}
