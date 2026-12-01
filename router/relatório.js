// Gera um CSV com os resultados mensais dos colaboradores.
// Uso: node router/relatório.js [--mes=YYYY-MM]
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { loadEnvFile } from "node:process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { atualizar as atualizarColaboradores } from "./colaboradores.js";
import { ehPrincipal, fecharPool, mesAtual } from "../bd/db.js";

const DIRETORIO_PROJETO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIRETORIO_ARMAZEM = path.join(DIRETORIO_PROJETO, "armazem");
const COLUNAS = [
  ["E-mail", "email"],
  ["Nome", "nome"],
  ["Equipe", "nome_equipe"],
  ["Cargo", "cargo"],
  ["Status", "status"],
  ["Unidade", "unidade_id"],
  ["Classificação operacional", "classificacao_operacional"],
  ["Data da métrica", "data_metrica"],
];

function validarMes(mes) {
  if (typeof mes !== "string" || !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(mes) || mes.startsWith("0000")) {
    throw new Error("Mês inválido. Use o formato YYYY-MM.");
  }
}

function escaparCsv(valor) {
  const texto = valor == null ? "" : String(valor);
  return `"${texto.replace(/"/g, '""')}"`;
}

export function gerarCsv(colaboradores) {
  const linhas = [
    COLUNAS.map(([titulo]) => escaparCsv(titulo)).join(";"),
    ...colaboradores.map((colaborador) =>
      COLUNAS.map(([, chave]) => escaparCsv(colaborador[chave])).join(";")
    ),
  ];
  return `\uFEFF${linhas.join("\r\n")}\r\n`;
}

export async function gerarRelatorio({ mes = mesAtual() } = {}) {
  validarMes(mes);
  const { doMes } = await atualizarColaboradores({ mes });
  const destino = path.join(DIRETORIO_ARMAZEM, `relatorio_colaboradores_${mes}.csv`);
  const temporario = `${destino}.${process.pid}.tmp`;

  await mkdir(DIRETORIO_ARMAZEM, { recursive: true });
  await writeFile(temporario, gerarCsv(doMes), "utf8");
  await rename(temporario, destino);

  console.log(`[relatorio] ${doMes.length} colaborador(es) exportado(s) para ${destino}`);
  return { arquivo: destino, total: doMes.length };
}

async function executar() {
  const envPath = path.join(DIRETORIO_PROJETO, ".env");
  if (existsSync(envPath)) loadEnvFile(envPath);

  const argumentoMes = process.argv.find((argumento) => argumento.startsWith("--mes="));
  const mes = argumentoMes?.slice("--mes=".length);

  try {
    await gerarRelatorio(mes ? { mes } : {});
  } finally {
    await fecharPool();
  }
}

if (ehPrincipal(import.meta.url)) {
  executar().catch((erro) => {
    console.error("[relatorio] erro ao gerar CSV:", erro.message);
    process.exitCode = 1;
  });
}
