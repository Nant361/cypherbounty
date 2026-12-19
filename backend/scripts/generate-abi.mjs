import { readFileSync, writeFileSync } from "node:fs";

function generate(name, source) {
  const destination = new URL("../packages/chain/src/" + name, import.meta.url);
  if (process.argv.includes("--check")) {
    if (readFileSync(destination, "utf8") !== source) {
      throw new Error(name + " is stale. Rebuild with npm run abi.");
    }
  } else {
    writeFileSync(destination, source);
  }
}
for (const suffix of ["", "V2"]) {
  const name = "ProgramEscrow" + suffix;
  const artifact = new URL("../contracts/out/" + name + ".sol/" + name + ".json", import.meta.url);
  const { abi, bytecode } = JSON.parse(readFileSync(artifact, "utf8"));
  if (!/^0x([0-9a-f]{2})+$/.test(bytecode.object)) throw new Error("Missing linked escrow bytecode");
  const header = "// Generated from contracts/src/" + name + ".sol by npm run abi.";
  generate("abi" + suffix + ".ts", [
    header, "export const programEscrowAbi = [",
    ...abi.map(item => "  " + JSON.stringify(item) + ","),
    "] as const;", "",
  ].join("\n"));
  generate("bytecode" + suffix + ".ts", [
    header, 'export const creationBytecode = "' + bytecode.object + '" as const;', "",
  ].join("\n"));
}
