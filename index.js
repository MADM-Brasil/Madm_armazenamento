// Inicia as atualizações agendadas. Mantenha este processo em execução.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { carregarEnv } from "./config/env.js";
import { iniciarTimer } from "./router/Timer.js";
import { iniciarApiMetricas } from "./router/metricsApi.js";

const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), ".env");
carregarEnv(envPath);

try {
  iniciarApiMetricas();
} catch (erro) {
  console.error("[api metricas] falha ao iniciar:", erro.message);
  process.exitCode = 1;
}

iniciarTimer().catch((erro) => {
  console.error("[timer] falha ao iniciar as atualizações:", erro);
  process.exitCode = 1;
});
