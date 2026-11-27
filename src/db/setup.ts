import { readFile } from "node:fs/promises";
import type { Pool, PoolClient } from "pg";
import { hashPassword } from "../passwords.js";

async function transaction(
  pool: Pool,
  action: (db: PoolClient) => Promise<void>,
) {
  const db = await pool.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(72460813)");
    await action(db);
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  } finally {
    db.release();
  }
}

export async function migrate(pool: Pool) {
  await transaction(pool, async (db) => {
    await db.query(
      "CREATE TABLE IF NOT EXISTS schema_migrations(version integer PRIMARY KEY)",
    );
    const migrations = [
      "001_core.sql",
      "002_workspace.sql",
      "003_workspace_created_at.sql",
    ];
    for (const [index, file] of migrations.entries()) {
      const version = index + 1;
      const applied = await db.query(
        "SELECT version FROM schema_migrations WHERE version=$1",
        [version],
      );
      if (applied.rowCount) continue;
      const sql = await readFile(
        new URL("../../migrations/" + file, import.meta.url),
        "utf8",
      );
      await db.query(sql);
      await db.query("INSERT INTO schema_migrations VALUES ($1)", [version]);
    }
  });
}

export const demoUsers = [
  {
    email: "platform@tenantdesk.example",
    role: "super_admin",
    slug: null,
    passwordKey: "DEMO_PLATFORM_PASSWORD",
  },
  {
    email: "admin@atlas.example",
    role: "tenant_admin",
    slug: "atlas",
    passwordKey: "DEMO_ATLAS_PASSWORD",
  },
  {
    email: "admin@birch.example",
    role: "tenant_admin",
    slug: "birch",
    passwordKey: "DEMO_BIRCH_PASSWORD",
  },
  {
    email: "reader@atlas.example",
    role: "tenant_user",
    slug: "atlas",
    passwordKey: "DEMO_READER_PASSWORD",
  },
] as const;

export async function seed(
  pool: Pool,
  env: Record<string, string | undefined>,
) {
  const accounts = await Promise.all(
    demoUsers.map(async (user) => {
      const password = env[user.passwordKey];
      if (!password || password.length < 12)
        throw Error("Set " + user.passwordKey + " to at least 12 characters");
      return { ...user, hash: await hashPassword(password) };
    }),
  );
  await transaction(pool, async (db) => {
    for (const [slug, name, plan, enabled, projectId, title] of [
      [
        "atlas",
        "Atlas Studio",
        "Team",
        true,
        "10a4ab01-52aa-4001-a001-000000000001",
        "Prepare the client onboarding guide",
      ],
      [
        "birch",
        "Birch Labs",
        "Basic",
        false,
        "10a4ab01-52aa-4001-a001-000000000002",
        "Review hosting renewal",
      ],
    ] as const) {
      await db.query(
        "INSERT INTO plans(name) VALUES ($1) ON CONFLICT DO NOTHING",
        [plan],
      );
      const planId = (
        await db.query("SELECT id FROM plans WHERE name=$1", [plan])
      ).rows[0].id;
      await db.query(
        "INSERT INTO plan_features VALUES ($1,'projects',$2) ON CONFLICT DO NOTHING",
        [planId, enabled],
      );
      await db.query(
        "INSERT INTO tenants(slug,name,plan_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING",
        [slug, name, planId],
      );
      await db.query(
        "INSERT INTO projects(id,tenant_id,title) SELECT $1,id,$3 FROM tenants WHERE slug=$2 ON CONFLICT DO NOTHING",
        [projectId, slug, title],
      );
    }
    for (const user of accounts) {
      await db.query(
        `INSERT INTO users(email,password_hash,role,tenant_id)
        VALUES ($1,$2,$3,(SELECT id FROM tenants WHERE slug=$4))
        ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash`,
        [user.email, user.hash, user.role, user.slug],
      );
    }
    await db.query(
      await readFile(
        new URL("../../fixtures/workspace.sql", import.meta.url),
        "utf8",
      ),
    );
  });
}
