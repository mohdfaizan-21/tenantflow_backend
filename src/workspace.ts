import { Router, type RequestHandler } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { HttpError, missing } from "./http.js";

type Module =
  "tasks" | "notes" | "members" | "milestones" | "bookmarks" | "activity";
const title = z.string().trim().min(1).max(120);
const listInput = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(2147483647).default(0),
});
const admin: RequestHandler = (_req, res, next) => {
  if (res.locals.actor.role !== "tenant_admin")
    throw new HttpError(
      403,
      "ROLE_FORBIDDEN",
      "Workspace administrator access required.",
    );
  next();
};
// These SQL fragments are server-owned. Only values are bound from requests.
const listQueries: Record<Module, string> = {
  tasks:
    "SELECT id,title,done FROM tasks WHERE tenant_id=$1 ORDER BY done,created_at DESC,id",
  notes:
    'SELECT n.id,n.body,n.author_id AS "authorId",u.email AS author,n.created_at AS "createdAt" FROM notes n JOIN users u ON u.tenant_id=n.tenant_id AND u.id=n.author_id WHERE n.tenant_id=$1 ORDER BY n.created_at DESC,n.id',
  members:
    "SELECT id,email,role FROM users WHERE tenant_id=$1 ORDER BY email,id",
  milestones:
    "SELECT id,title,to_char(due_date,'YYYY-MM-DD') AS \"dueDate\" FROM milestones WHERE tenant_id=$1 ORDER BY due_date,id",
  bookmarks:
    "SELECT id,title,url FROM bookmarks WHERE tenant_id=$1 ORDER BY created_at DESC,id",
  activity:
    'SELECT id,module,action,created_at AS "createdAt" FROM activity WHERE tenant_id=$1 AND module=ANY($4::text[]) ORDER BY created_at DESC,id',
};

// One round trip replaces a separate pool checkout for every dashboard card.
// Each UNION branch is skipped when its module is not enabled.
const reportQuery = `
  SELECT 'projects' AS module,count(*)::int AS total,NULL::int AS completed
    FROM projects WHERE tenant_id=$1 HAVING 'projects'=ANY($2::text[])
  UNION ALL
  SELECT 'notes',count(*)::int,NULL::int
    FROM notes WHERE tenant_id=$1 HAVING 'notes'=ANY($2::text[])
  UNION ALL
  SELECT 'members',count(*)::int,NULL::int
    FROM users WHERE tenant_id=$1 HAVING 'members'=ANY($2::text[])
  UNION ALL
  SELECT 'milestones',count(*)::int,NULL::int
    FROM milestones WHERE tenant_id=$1 HAVING 'milestones'=ANY($2::text[])
  UNION ALL
  SELECT 'bookmarks',count(*)::int,NULL::int
    FROM bookmarks WHERE tenant_id=$1 HAVING 'bookmarks'=ANY($2::text[])
  UNION ALL
  SELECT 'tasks',count(*)::int,count(*) FILTER (WHERE done)::int
    FROM tasks WHERE tenant_id=$1 HAVING 'tasks'=ANY($2::text[])`;

export function workspace(pool: Pool) {
  const router = Router();
  router.get("/workspace-report", admin, async (_req, res) => {
    const { tenantId, features } = res.locals.actor;
    const [counts, activity] = await Promise.all([
      pool.query(reportQuery, [tenantId, features]),
      features.includes("activity")
        ? pool.query(listQueries.activity + " LIMIT $2 OFFSET $3", [
            tenantId,
            5,
            0,
            features,
          ])
        : null,
    ]);
    const tasks = counts.rows.find((row) => row.module === "tasks");
    res.json({
      totals: Object.fromEntries(
        counts.rows
          .filter((row) => row.module !== "tasks")
          .map((row) => [row.module, row.total]),
      ),
      tasks: tasks
        ? { total: tasks.total, completed: tasks.completed }
        : null,
      activity: activity?.rows ?? null,
    });
  });
  for (const module of Object.keys(listQueries) as Module[]) {
    router.use("/" + module, (_req, res, next) => {
      const actor = res.locals.actor;
      if (
        !actor.tenantId ||
        (module === "activity" && actor.role !== "tenant_admin")
      )
        throw new HttpError(
          403,
          "ROLE_FORBIDDEN",
          "Workspace role does not allow access.",
        );
      if (!actor.features.includes(module))
        throw new HttpError(
          403,
          "FEATURE_DISABLED",
          "This module is disabled on your plan.",
        );
      next();
    });
    router.get("/" + module, async (req, res) => {
      const { limit, offset } = listInput.parse(req.query);
      const { tenantId, features } = res.locals.actor;
      const params =
        module === "activity"
          ? [tenantId, limit, offset, features]
          : [tenantId, limit, offset];
      res.json(
        (await pool.query(listQueries[module] + " LIMIT $2 OFFSET $3", params))
          .rows,
      );
    });
  }
  router.param("id", (_req, _res, next, id) => {
    z.uuid().parse(id);
    next();
  });
  router.post("/tasks", admin, async (req, res) => {
    const input = z.strictObject({ title }).parse(req.body);
    const result = await pool.query(
      "INSERT INTO tasks(tenant_id,title) VALUES ($1,$2) RETURNING id,title,done",
      [res.locals.actor.tenantId, input.title],
    );
    res.status(201).json(result.rows[0]);
  });
  router.patch("/tasks/:id", async (req, res) => {
    const { done } = z.strictObject({ done: z.boolean() }).parse(req.body);
    const result = await pool.query(
      "UPDATE tasks SET done=$3 WHERE tenant_id=$1 AND id=$2 RETURNING id,title,done",
      [res.locals.actor.tenantId, req.params.id, done],
    );
    res.json(result.rows[0] ?? missing());
  });
  router.post("/notes", async (req, res) => {
    const { body } = z
      .strictObject({ body: z.string().trim().min(1).max(1000) })
      .parse(req.body);
    const actor = res.locals.actor;
    const result = await pool.query(
      'INSERT INTO notes(tenant_id,author_id,body) VALUES ($1,$2,$3) RETURNING id,body,author_id AS "authorId",created_at AS "createdAt"',
      [actor.tenantId, actor.id, body],
    );
    res.status(201).json({ ...result.rows[0], author: actor.email });
  });
  router.delete("/notes/:id", async (req, res) => {
    const actor = res.locals.actor;
    const result = await pool.query(
      "DELETE FROM notes WHERE tenant_id=$1 AND id=$2 AND (author_id=$3 OR $4::boolean)",
      [actor.tenantId, req.params.id, actor.id, actor.role === "tenant_admin"],
    );
    if (!result.rowCount) missing();
    res.sendStatus(204);
  });
  router.post("/milestones", admin, async (req, res) => {
    const input = z
      .strictObject({
        title,
        dueDate: z.iso.date().refine((date) => date >= "0001-01-01"),
      })
      .parse(req.body);
    const result = await pool.query(
      `INSERT INTO milestones(tenant_id,title,due_date) VALUES ($1,$2,$3) RETURNING id,title,to_char(due_date,'YYYY-MM-DD') AS "dueDate"`,
      [res.locals.actor.tenantId, input.title, input.dueDate],
    );
    res.status(201).json(result.rows[0]);
  });
  router.post("/bookmarks", admin, async (req, res) => {
    const input = z
      .strictObject({
        title,
        url: z
          .url({ protocol: /^https?$/ })
          .max(2048)
          .refine((value) => /^https?:\/\//.test(value)),
      })
      .parse(req.body);
    const result = await pool.query(
      "INSERT INTO bookmarks(tenant_id,title,url) VALUES ($1,$2,$3) RETURNING id,title,url",
      [res.locals.actor.tenantId, input.title, input.url],
    );
    res.status(201).json(result.rows[0]);
  });
  for (const table of ["tasks", "milestones", "bookmarks"] as const) {
    router.delete("/" + table + "/:id", admin, async (req, res) => {
      const result = await pool.query(
        "DELETE FROM " + table + " WHERE tenant_id=$1 AND id=$2",
        [res.locals.actor.tenantId, req.params.id],
      );
      if (!result.rowCount) missing();
      res.sendStatus(204);
    });
  }
  return router;
}
