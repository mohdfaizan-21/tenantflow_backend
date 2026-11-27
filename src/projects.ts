import { Router } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { HttpError, missing } from "./http.js";
const body = z.strictObject({ title: z.string().trim().min(1).max(120) });
const page = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  offset: z.coerce.number().int().min(0).max(2147483647).default(0),
});
const fields =
  'id, title, created_at AS "createdAt", updated_at AS "updatedAt"';

export function projects(pool: Pool) {
  const router = Router();
  router.use((req, res, next) => {
    const actor = res.locals.actor;
    if (
      !actor.tenantId ||
      (req.method !== "GET" &&
        req.method !== "HEAD" &&
        actor.role !== "tenant_admin")
    ) {
      throw new HttpError(
        403,
        "ROLE_FORBIDDEN",
        "Your role cannot perform this project action.",
      );
    }
    if (!actor.features.includes("projects"))
      throw new HttpError(
        403,
        "FEATURE_DISABLED",
        "Projects is disabled for this plan.",
      );
    next();
  });
  router.get("/", async (req, res) => {
    const { limit, offset } = page.parse(req.query);
    const result = await pool.query(
      "SELECT " +
        fields +
        " FROM projects WHERE tenant_id=$1 ORDER BY created_at DESC,id DESC LIMIT $2 OFFSET $3",
      [res.locals.actor.tenantId, limit, offset],
    );
    res.json(result.rows);
  });
  router.post("/", async (req, res) => {
    const { title } = body.parse(req.body);
    const result = await pool.query(
      "INSERT INTO projects(tenant_id,title) VALUES ($1,$2) RETURNING " +
        fields,
      [res.locals.actor.tenantId, title],
    );
    res.status(201).json(result.rows[0]);
  });
  router.param("id", (req, _res, next, id) => {
    z.uuid().parse(id);
    next();
  });
  router.get("/:id", async (req, res) => {
    const result = await pool.query(
      "SELECT " + fields + " FROM projects WHERE tenant_id=$1 AND id=$2",
      [res.locals.actor.tenantId, req.params.id],
    );
    res.json(result.rows[0] ?? missing());
  });
  router.patch("/:id", async (req, res) => {
    const { title } = body.parse(req.body);
    const result = await pool.query(
      "UPDATE projects SET title=$3,updated_at=now() WHERE tenant_id=$1 AND id=$2 RETURNING " +
        fields,
      [res.locals.actor.tenantId, req.params.id, title],
    );
    res.json(result.rows[0] ?? missing());
  });
  router.delete("/:id", async (req, res) => {
    const result = await pool.query(
      "DELETE FROM projects WHERE tenant_id=$1 AND id=$2",
      [res.locals.actor.tenantId, req.params.id],
    );
    if (!result.rowCount) missing();
    res.sendStatus(204);
  });
  return router;
}
