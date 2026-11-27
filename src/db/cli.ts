import pg from "pg";
import { migrate, seed } from "./setup.js";
if (!process.env.DATABASE_URL) throw Error("Set DATABASE_URL");
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
try {
  const action = process.argv[2];
  if (action === "migrate") await migrate(pool);
  else if (action === "seed") await seed(pool, process.env);
  else throw Error("Expected migrate or seed");
  console.log(action + " complete");
} finally {
  await pool.end();
}
