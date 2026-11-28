/* Writes src/contract.schema.json from src/contract.ts. Run after
 * changing the contract (`pnpm contract`), then copy both files to
 * Shotlify. contract.spec.ts fails until the two match. */
import { writeFileSync } from "node:fs";

import { contractJson } from "../src/contract.ts";

const file = new URL("../src/contract.schema.json", import.meta.url);
writeFileSync(file, contractJson());
console.log(`wrote ${file.pathname}`);
