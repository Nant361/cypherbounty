import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { userInfo } from "node:os";
import { promisify } from "node:util";
import { measure } from "./benchmark-measures.mjs";

const exec = promisify(execFile);
const run = (tool, args) => exec(tool, args, {env:{PATH:process.env.PATH, LC_ALL:"C"}});

// Only new socket directories are passed to libpq. Neither cluster listens on TCP.
async function cluster(work) {
  const host = await mkdtemp("/tmp/cb-restore-");
  const data = host + "/data";
  const connect = ["--host", host, "--port", "5497", "--username", userInfo().username, "--no-password"];
  const ctl = (...args) => run("pg_ctl", ["-D", data, "-w", ...args]);
  let started = false;
  try {
    await run("initdb", ["--no-instructions", "--encoding=UTF8", "--locale=C", "-A", "peer",
      "--auth-host=reject", "-D", data]);
    await ctl("-l", host + "/postgres.log", "-o", "-k " + host + " -p 5497 -c listen_addresses=''", "start");
    started = true;
    return await work({host, connect});
  } finally {
    if (started) await ctl("stop", "-m", "fast");
    await rm(host, {recursive:true,force:true});
  }
}

export async function restoreDrill() {
  const migrations = (await readdir("db/migrations")).filter(name => name.endsWith(".sql"))
    .sort().flatMap(name => ["-f", "db/migrations/" + name]);
  const psql = (args, name, ...extra) => run("psql", [...args, "--dbname", name, "-XqAt",
    "-v", "ON_ERROR_STOP=1", ...migrations, ...extra]);
  const payloads = Array.from({length:128}, () => randomBytes(3072).toString("base64"));
  return cluster(async ({host, connect}) => {
    const seed = host + "/synthetic.sql", dump = host + "/synthetic.dump";
    await writeFile(seed, `
      SET search_path=cipherbounty;
      INSERT INTO sessions VALUES ('s','fixture','local',now(),'researcher');
      INSERT INTO challenges VALUES ('c','fixture','n','synthetic','local',now());
      INSERT INTO report_keys(vault,wallet,fingerprint,armor,signature)
        VALUES ('test','author','a','fixture','fixture'), ('test','triager','t','fixture','fixture');
      COPY reports (id,vault,author,triager,ciphertext,award_id,consent_nonce,deadline,signature) FROM stdin;
${payloads.map((body,i) => [randomBytes(16).toString("hex"), "test", "author", "triager", body,
        "award"+i, i, 1, "fixture"].join("\t")).join("\n")}
\\.
`);
    await psql(connect, "postgres", "-f", seed);
    await run("pg_dump", [...connect, "--format=custom", "--no-privileges", "--file", dump,
      "--exclude-table-data=cipherbounty.sessions", "--exclude-table-data=cipherbounty.challenges", "postgres"]);
    return cluster(async ({connect:target}) => {
      const restore = await measure(async i => {
        const name = "cb_restore_" + i;
        await run("createdb", [...target, name]);
        await run("pg_restore", [...target, "--no-owner", "--no-privileges", "--single-transaction", "--dbname", name, dump]);
        const {stdout} = await psql(target, name, "-c", `
          SET search_path=cipherbounty;
          SELECT ciphertext FROM reports
            WHERE NOT EXISTS (SELECT 1 FROM sessions) AND NOT EXISTS (SELECT 1 FROM challenges)
            AND (SELECT count(*) FROM report_events) = ${payloads.length}
            ORDER BY consent_nonce::int;`);
        assert.ok(stdout.trim() === payloads.join("\n"), "Restored data does not match fixture");
      });
      return { postgres:(await run("pg_restore", ["--version"])).stdout.trim(), reports:payloads.length, restore };
    });
  });
}
