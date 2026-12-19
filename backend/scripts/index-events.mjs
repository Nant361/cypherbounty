// Read-only chain access. Runs on demand and never requests a wallet.
import { listPrograms, syncRoles } from "../server/programs.ts";
import { indexProgram } from "../server/indexer.ts";
import { db } from "../server/db.ts";
try {
  for (const project of await listPrograms()) {
    try {
      const current = await syncRoles(project);
      let result, inserted = 0;
      do {
        result = await indexProgram(current,16);
        inserted += result.inserted;
      } while (result.through < result.head);
      console.log(current.address,"through",String(result.through),"new events",inserted);
    } catch (error) {
      console.error(project.address,"Sync paused. Run again from the last checkpoint.",error.name);
      process.exitCode = 1;
    }
  }
} finally { await db.end(); }
