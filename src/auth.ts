import { Router, type RequestHandler } from "express";
import { randomBytes } from "node:crypto";
import jwt from "jsonwebtoken";
import type { Pool } from "pg";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { hashPassword, verifyPassword } from "./passwords.js";
import { HttpError, invalidSession } from "./http.js";

const audience = "tenant-desk";
const issuer = "tenant-desk-api";
const loginInput = z.strictObject({
  email: z.email().max(254),
  password: z.string().min(1).max(256),
});

export function auth(pool: Pool, secret: string) {
  const router = Router();
  const dummyHash = hashPassword(randomBytes(32).toString("hex"));
  router.post(
    "/auth/login",
    rateLimit({
      windowMs: 15 * 60_000,
      limit: 45,
      skipSuccessfulRequests: true,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message: {
        error: {
          code: "RATE_LIMITED",
          message: "Too many login attempts. Try again later.",
        },
      },
    }),
    async (req, res) => {
      const input = loginInput.parse(req.body);
      const user = (
        await pool.query("SELECT id,password_hash FROM users WHERE email=$1", [
          input.email.toLowerCase(),
        ])
      ).rows[0];
      const matches = await verifyPassword(
        input.password,
        user?.password_hash ?? (await dummyHash),
      );
      if (!matches || !user)
        throw new HttpError(
          401,
          "BAD_CREDENTIALS",
          "Email or password is incorrect.",
        );
      const token = jwt.sign({}, secret, {
        subject: user.id,
        algorithm: "HS256",
        issuer,
        audience,
        expiresIn: "30m",
      });
      res.json({ token, expiresIn: 1800 });
    },
  );

  const authenticate: RequestHandler = async (req, res, next) => {
    const header = req.get("authorization") ?? "";
    const match = /^Bearer ([^ ]+)$/i.exec(header);
    if (!match) return invalidSession();
    let userId;
    try {
      const payload = jwt.verify(match[1], secret, {
        algorithms: ["HS256"],
        issuer,
        audience,
      });
      if (
        typeof payload === "string" ||
        !z.uuid().safeParse(payload.sub).success ||
        !payload.exp
      )
        return invalidSession();
      userId = payload.sub;
    } catch {
      return invalidSession();
    }
    const user = (
      await pool.query(
        `SELECT u.id,u.email,u.role,u.tenant_id AS "tenantId",
      t.name AS "tenantName",p.id AS "planId", p.name AS "planName",
      ARRAY(SELECT feature_key FROM plan_features WHERE plan_id=t.plan_id AND enabled ORDER BY feature_key) AS features
      FROM users u LEFT JOIN tenants t ON t.id=u.tenant_id LEFT JOIN plans p ON p.id=t.plan_id WHERE u.id=$1`,
        [userId],
      )
    ).rows[0];
    if (!user) return invalidSession();
    res.locals.actor = user;
    next();
  };
  return { router, authenticate };
}
