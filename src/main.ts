import fs from "node:fs";
import { fileURLToPath } from "node:url";

/** True when this module is the script node was started with (handles Windows drive-letter casing). */
export function isMain(metaUrl: string): boolean {
  if (!process.argv[1]) return false;
  try {
    const a = fileURLToPath(metaUrl);
    const b = fs.realpathSync(process.argv[1]);
    return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
}
