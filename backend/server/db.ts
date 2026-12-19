import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { Pool, type PoolClient } from "pg";

const shared = globalThis as typeof globalThis & { cbDatabase?: Pool };
function createPool() {
  const pool = new Pool({
    ...(process.env.CIPHERBOUNTY_DATABASE_URL
      ? { connectionString: process.env.CIPHERBOUNTY_DATABASE_URL }
      : { host: join(homedir(), ".local/share/cipherbounty/web-db"), port: 5497,
        user: userInfo().username, database: "postgres" }),
    max: 5, connectionTimeoutMillis: 3000, idleTimeoutMillis: 10_000,
    options: "-c search_path=cipherbounty,pg_catalog",
  });
  pool.on("error", () => console.warn("Report database connection closed."));
  return pool;
}
export const db = shared.cbDatabase ??= createPool();

export async function transaction<T>(run: (connection: PoolClient) => Promise<T>): Promise<T> {
  const connection = await db.connect();
  try {
    await connection.query("BEGIN");
    const result = await run(connection);
    await connection.query("COMMIT");
    return result;
  } catch (error) {
    await connection.query("ROLLBACK");
    throw error;
  } finally { connection.release(); }
}
