// Inicia as atualizações agendadas. Mantenha este processo em execução.
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { iniciarTimer } from "./router/Timer.js";
import { iniciarApiMetricas } from "./router/metricsApi.js";

const envPath = path.join(path.dirname(fileURLToPath(import.meta.url)), ".env");
if (existsSync(envPath)) loadEnvFile(envPath);

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => console.log(`Rodando na porta ${PORT}`));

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
