import { mkdir, writeFile } from "node:fs/promises";
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw Error("DATABASE_URL is required.");
if (process.env.PERF_ALLOW_LOCAL !== "1")
  throw Error("Set PERF_ALLOW_LOCAL=1 to inspect local performance fixtures.");
const host = new URL(connectionString).hostname;
if (!new Set(["localhost", "127.0.0.1", "[::1]"]).has(host))
  throw Error("Query-plan inspection is restricted to local PostgreSQL.");

const pool = new pg.Pool({ connectionString, max: 1 });
const fixture = (
  await pool.query(`SELECT u.id,u.email,u.tenant_id AS "tenantId",
    ARRAY(SELECT feature_key FROM plan_features WHERE plan_id=t.plan_id AND enabled ORDER BY feature_key) AS features
    FROM users u JOIN tenants t ON t.id=u.tenant_id
    WHERE t.slug='perf-workspace-1' AND u.role='tenant_admin'`)
).rows[0];
if (!fixture) throw Error("Run npm run perf:setup before perf:explain.");

const reportQuery = `
  SELECT 'projects' AS module,count(*)::int AS total,NULL::int AS completed FROM projects WHERE tenant_id=$1 HAVING 'projects'=ANY($2::text[])
  UNION ALL SELECT 'notes',count(*)::int,NULL::int FROM notes WHERE tenant_id=$1 HAVING 'notes'=ANY($2::text[])
  UNION ALL SELECT 'members',count(*)::int,NULL::int FROM users WHERE tenant_id=$1 HAVING 'members'=ANY($2::text[])
  UNION ALL SELECT 'milestones',count(*)::int,NULL::int FROM milestones WHERE tenant_id=$1 HAVING 'milestones'=ANY($2::text[])
  UNION ALL SELECT 'bookmarks',count(*)::int,NULL::int FROM bookmarks WHERE tenant_id=$1 HAVING 'bookmarks'=ANY($2::text[])
  UNION ALL SELECT 'tasks',count(*)::int,count(*) FILTER (WHERE done)::int FROM tasks WHERE tenant_id=$1 HAVING 'tasks'=ANY($2::text[])`;

const queries = {
  login_lookup: {
    sql: "SELECT id,password_hash FROM users WHERE email=$1",
    params: [fixture.email],
  },
  auth_context: {
    sql: `SELECT u.id,u.email,u.role,u.tenant_id AS "tenantId",
      t.name AS "tenantName",p.id AS "planId",p.name AS "planName",
      ARRAY(SELECT feature_key FROM plan_features WHERE plan_id=t.plan_id AND enabled ORDER BY feature_key) AS features
      FROM users u LEFT JOIN tenants t ON t.id=u.tenant_id
      LEFT JOIN plans p ON p.id=t.plan_id WHERE u.id=$1`,
    params: [fixture.id],
  },
  projects_list: {
    sql: "SELECT id,title,created_at,updated_at FROM projects WHERE tenant_id=$1 ORDER BY created_at DESC,id DESC LIMIT 25 OFFSET 0",
    params: [fixture.tenantId],
  },
  activity_list: {
    sql: "SELECT id,module,action,created_at FROM activity WHERE tenant_id=$1 AND module=ANY($2::text[]) ORDER BY created_at DESC,id LIMIT 25 OFFSET 0",
    params: [fixture.tenantId, fixture.features],
  },
  dashboard_counts: {
    sql: reportQuery,
    params: [fixture.tenantId, fixture.features],
  },
};

const output = {};
function collect(plan, nodes = [], indexes = []) {
  nodes.push(plan["Node Type"]);
  if (plan["Index Name"]) indexes.push(plan["Index Name"]);
  for (const child of plan.Plans ?? []) collect(child, nodes, indexes);
  return { nodes: [...new Set(nodes)], indexes: [...new Set(indexes)] };
}
for (const [name, query] of Object.entries(queries)) {
  const result = await pool.query(
    "EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) " + query.sql,
    query.params,
  );
  const explanation = result.rows[0]["QUERY PLAN"][0];
  output[name] = explanation;
  const shape = collect(explanation.Plan);
  console.log(
    JSON.stringify({
      query: name,
      planningMs: explanation["Planning Time"],
      executionMs: explanation["Execution Time"],
      nodes: shape.nodes,
      indexes: shape.indexes,
    }),
  );
}
await mkdir(new URL("./results/", import.meta.url), { recursive: true });
await writeFile(
  new URL("./results/query-plans.json", import.meta.url),
  JSON.stringify(output, null, 2),
);
await pool.end();
