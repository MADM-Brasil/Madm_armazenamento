import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { iniciarApiMetricas } from "./router/metricsApi.js";

const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), ".env");
if (existsSync(envPath)) loadEnvFile(envPath);

if (!iniciarApiMetricas()) {
  process.exitCode = 1;
}
