import path from "node:path";
import { fileURLToPath } from "node:url";
import { carregarEnv } from "./config/env.js";
import { iniciarApiMetricas } from "./router/metricsApi.js";

const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), ".env");
carregarEnv(envPath);

if (!iniciarApiMetricas()) {
  process.exitCode = 1;
}
