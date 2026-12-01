// Remove dados consultados e relatórios mensais gerados em armazem.
// Uso: node router/limpar.js
import { mkdir, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DADOS_DIR, ehPrincipal } from "../bd/db.js";

const DIRETORIO_ARMAZEM = path.dirname(DADOS_DIR);

export function ehRelatorioGerado(nome) {
  return /^relatorio_colaboradores_[0-9]{4}-(0[1-9]|1[0-2])\.csv$/.test(nome);
}

export async function limparDados() {
  await rm(DADOS_DIR, { recursive: true, force: true });
  await mkdir(DIRETORIO_ARMAZEM, { recursive: true });

  let relatoriosRemovidos = 0;
  const entradas = await readdir(DIRETORIO_ARMAZEM, { withFileTypes: true });
  for (const entrada of entradas) {
    if (entrada.isFile() && ehRelatorioGerado(entrada.name)) {
      await rm(path.join(DIRETORIO_ARMAZEM, entrada.name));
      relatoriosRemovidos += 1;
    }
  }

  console.log(`[limpar] dados em armazem/dados removidos; ${relatoriosRemovidos} relatório(s) mensal(is) removido(s)`);
}

if (ehPrincipal(import.meta.url)) {
  limparDados().catch((erro) => {
    console.error("[limpar] erro ao remover os dados:", erro.message);
    process.exitCode = 1;
  });
}
