import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export function loadLocalEnv(): void {
  const envPath = path.join(root, ".env");
  if (!fs.existsSync(envPath)) return;
  process.loadEnvFile(envPath);
}
