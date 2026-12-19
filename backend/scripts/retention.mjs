import { db } from "../server/db.ts";
import { retentionPlan } from "../server/retention.ts";

const args = process.argv.slice(2);
if (process.env.CIPHERBOUNTY_DATABASE_URL) {
  console.error("Only the private local cluster is supported by this command.");
  process.exitCode = 2;
} else if (!(args.length===2 || (args.length===4 && args[2]==="--apply"))) {
  console.error("Usage: npm run web:retention -- <vault> <YYYY-MM-DD> [--apply <preview digest>]");
  process.exitCode = 2;
} else {
  try {
    const {counts,digest,removed} = await retentionPlan(args[0],args[1],args[3]);
    console.log(args.length===2 ? "Preview only" : "Removal complete", counts, "Removed", removed);
    if (digest) console.log("Review holds and backups before applying this preview.",digest);
  } catch {
    console.error("No change confirmed. Check the cluster, date, address and preview before retrying.");
    process.exitCode = 1;
  } finally { await db.end(); }
}
