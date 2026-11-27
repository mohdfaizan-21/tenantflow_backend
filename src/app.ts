import express from "express";
import cors from "cors";
import helmet from "helmet";
import swagger from "swagger-ui-express";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import type { Pool } from "pg";
import { auth } from "./auth.js";
import { projects } from "./projects.js";
import { workspace } from "./workspace.js";
import { platform } from "./platform.js";
import { missing, handleError } from "./http.js";

const spec = JSON.parse(
  readFileSync(new URL("../openapi.json", import.meta.url), "utf8"),
);
export function createApp(
  pool: Pool,
  secret: string,
  origin: string,
  proxyHops = 0,
) {
  if (Buffer.byteLength(secret) < 32)
    throw Error("JWT_SECRET requires at least 32 bytes");
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", proxyHops);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { "upgrade-insecure-requests": null },
      },
    }),
  );
  app.use(cors({ origin }));
  app.use((req, res, next) => {
    const id = randomUUID();
    res.locals.requestId = id;
    res.set("X-Request-ID", id);
    if (process.env.NODE_ENV !== "test")
      res.on("finish", () =>
        console.log(
          JSON.stringify({
            id,
            method: req.method,
            path: req.path,
            status: res.statusCode,
          }),
        ),
      );
    next();
  });
  app.get("/", (_req, res) =>
    res.json({
      service: "Tenant Desk",
      health: "/health",
      docs: "/docs/",
      api: "/api/v1",
    }),
  );
  app.get("/health", async (_req, res) => {
    await pool.query("SELECT 1");
    res.json({ status: "ok" });
  });
  app.get("/openapi.json", (_req, res) => res.json(spec));
  app.use(
    "/docs",
    swagger.serve,
    swagger.setup(spec, { customSiteTitle: "Tenant Desk API" }),
  );
  const api = express.Router();
  api.use((_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  });
  api.use(express.json({ limit: "16kb" }));
  const { router, authenticate } = auth(pool, secret);
  api.use(router);
  api.use(authenticate);
  api.get("/me", (_req, res) => res.json(res.locals.actor));
  api.use("/projects", projects(pool));
  api.use(workspace(pool));
  api.use(platform(pool));
  app.use("/api/v1", api);
  app.use(() => missing());
  app.use(handleError);
  return app;
}
