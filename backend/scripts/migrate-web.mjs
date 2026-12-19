// Use the same connection settings as the web server without exposing a URI in argv.
import { readdir, readFile } from "node:fs/promises";
import { db } from "../server/db.ts";

const directory = new URL("../db/migrations/", import.meta.url);
let current = "database connection";
try {
  for (const file of (await readdir(directory)).filter(name => name.endsWith(".sql")).sort()) {
    current = file;
    await db.query(await readFile(new URL(file, directory), "utf8"));
  }
} catch (error) {
  console.error("Database setup failed at", current, error.code ?? error.name);
  process.exitCode = 1;
} finally {
  await db.end();
}
