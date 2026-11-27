import pg from "pg";
import { createApp } from "./app.js";
const { DATABASE_URL, JWT_SECRET, FRONTEND_ORIGIN } = process.env;
if (!DATABASE_URL || !JWT_SECRET || !FRONTEND_ORIGIN)
  throw Error("Set DATABASE_URL, JWT_SECRET and FRONTEND_ORIGIN");
const proxyHops = Number(process.env.TRUST_PROXY_HOPS ?? 0);
if (!Number.isInteger(proxyHops) || proxyHops < 0)
  throw Error("Invalid TRUST_PROXY_HOPS");
const pool = new pg.Pool({
  connectionString: DATABASE_URL,
  max: 10,
  connectionTimeoutMillis: 5000,
});
pool.on("error", (err) =>
  console.error("Idle database connection failed", err.name),
);
const port = Number(process.env.PORT ?? 4000);
const server = createApp(pool, JWT_SECRET, FRONTEND_ORIGIN, proxyHops).listen(
  port,
  () => console.log("Tenant Desk API listening on port", port),
);
function stop() {
  server.close(() => {
    void pool.end();
  });
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
