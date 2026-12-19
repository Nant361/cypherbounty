import { copyFileSync } from "node:fs";
const bundled = new URL("../node_modules/@zama-fhe/sdk/dist/esm/encrypt.worker.js", import.meta.url);
copyFileSync(bundled, new URL("./public/fhe-worker.js", import.meta.url));
