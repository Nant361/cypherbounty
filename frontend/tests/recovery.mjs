import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { Client } from "pg";

const run = promisify(execFile);

// The caller has already created and populated an isolated test database.
export async function restoredCopy(source, inspect) {
  const { name } = (await source.query("SELECT current_database() AS name")).rows[0];
  const host = join(homedir(), ".local/share/cipherbounty/web-db");
  const port = 5497, user = userInfo().username;
  const uri = db => "postgresql:///" + db + "?host=" + encodeURIComponent(host) + "&port=" + port;
  assert.match(name, /^cb_test_[a-f0-9]{24}$/);
  assert.equal(process.env.CIPHERBOUNTY_DATABASE_URL, uri(name));
  const database = "cb_restore_" + randomBytes(12).toString("hex");
  const directory = await mkdtemp(join(tmpdir(), "cb-restore-"));
  const file = join(directory, "synthetic.dump");
  const args = ["--host", host, "--port", String(port), "--username", user, "--no-password"];
  try {
    await run("pg_dump", [...args, "--format=custom", "--no-privileges",
      "--exclude-table-data=cipherbounty.sessions", "--exclude-table-data=cipherbounty.challenges",
      "--file", file, name]);
    await source.query("CREATE DATABASE " + database);
    try {
      await run("pg_restore", [...args, "--no-owner", "--no-privileges", "--single-transaction", "--dbname", database, file]);
      await run("bash", ["backend/scripts/web-db.sh"], {env:{...process.env,CIPHERBOUNTY_DATABASE_URL:uri(database)}});
      const copy = new Client({host, port, user, database, options:"-c search_path=cipherbounty,pg_catalog"});
      await copy.connect();
      try {
        assert.equal((await copy.query("SELECT current_database() AS name")).rows[0].name, database);
        await inspect(copy);
      } finally { await copy.end(); }
    } finally { await source.query("DROP DATABASE " + database); }
  } finally { await rm(directory, {recursive:true,force:true}); }
}
