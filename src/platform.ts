import { Router } from "express";
import type { Pool } from "pg";
import { z } from "zod";
import { platformOnly, missing } from "./http.js";
import { hashPassword } from "./passwords.js";
export function platform(pool: Pool) {
  const router = Router();
  router.use(platformOnly);
  router.param("id", (_req, _res, next, id) => {
    z.uuid().parse(id);
    next();
  });
  router.get("/plans", async (_req, res) => {
    res.json(
      (
        await pool.query(`SELECT p.id,p.name,COALESCE((
      SELECT json_agg(json_build_object('key',f.key,'label',f.label,'enabled',coalesce(pf.enabled,false)) ORDER BY f.key)
      FROM features f LEFT JOIN plan_features pf ON pf.feature_key=f.key AND pf.plan_id=p.id
      ),'[]') AS features FROM plans p ORDER BY p.name`)
      ).rows,
    );
  });
  router.post("/plans", async (req, res) => {
    const { name } = z
      .strictObject({ name: z.string().trim().min(1).max(60) })
      .parse(req.body);
    res
      .status(201)
      .json(
        (
          await pool.query(
            "INSERT INTO plans(name) VALUES ($1) RETURNING id,name",
            [name],
          )
        ).rows[0],
      );
  });
  router.put("/plans/:id/features/:key", async (req, res) => {
    const { enabled } = z
      .strictObject({ enabled: z.boolean() })
      .parse(req.body);
    const result = await pool.query(
      `INSERT INTO plan_features(plan_id,feature_key,enabled) VALUES ($1,$2,$3)
      ON CONFLICT(plan_id,feature_key) DO UPDATE SET enabled=excluded.enabled
      RETURNING plan_id AS "planId",feature_key AS key,enabled`,
      [req.params.id, req.params.key, enabled],
    );
    res.json(result.rows[0]);
  });
  router.get("/tenants", async (_req, res) => {
    res.json(
      (
        await pool.query(
          'SELECT id,name,slug,plan_id AS "planId",created_at AS "createdAt" FROM tenants ORDER BY name',
        )
      ).rows,
    );
  });
  router.post("/tenants", async (req, res) => {
    const input = z
      .strictObject({
        name: z.string().trim().min(2).max(100),
        slug: z
          .string()
          .trim()
          .toLowerCase()
          .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
          .min(2)
          .max(60),
        planId: z.uuid(),
        adminEmail: z.email().max(254).transform((email) => email.toLowerCase()),
        adminPassword: z.string().min(12).max(256),
      })
      .parse(req.body);
    const passwordHash = await hashPassword(input.adminPassword);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const tenant = (
        await client.query(
          `INSERT INTO tenants(name,slug,plan_id)
           VALUES ($1,$2,$3)
           RETURNING id,name,slug,plan_id AS "planId",created_at AS "createdAt"`,
          [input.name, input.slug, input.planId],
        )
      ).rows[0];
      await client.query(
        `INSERT INTO users(email,password_hash,role,tenant_id)
         VALUES ($1,$2,'tenant_admin',$3)`,
        [input.adminEmail, passwordHash, tenant.id],
      );
      await client.query("COMMIT");
      res.status(201).json(tenant);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  });
  router.patch("/tenants/:id/plan", async (req, res) => {
    const { planId } = z.strictObject({ planId: z.uuid() }).parse(req.body);
    const result = await pool.query(
      'UPDATE tenants SET plan_id=$2 WHERE id=$1 RETURNING id,name,slug,plan_id AS "planId",created_at AS "createdAt"',
      [req.params.id, planId],
    );
    res.json(result.rows[0] ?? missing());
  });
  return router;
}
