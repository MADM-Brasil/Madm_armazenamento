// Conexão compartilhada e utilitários de armazenamento local do "armazem".
import pg from "pg";
import { mkdir, writeFile, rename } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DADOS_DIR = path.join(__dirname, "..", "armazem", "dados");

let pool;
export function getPool() {
  if (!pool) {
    const connectionString = process.env.DATABASE_URL;
    const hasConnectionSettings = process.env.DB_HOST && process.env.DB_USER && process.env.DB_NAME;
    if (!connectionString && !hasConnectionSettings) {
      throw new Error("Defina DATABASE_URL ou DB_HOST, DB_USER e DB_NAME no ambiente ou no arquivo .env.");
    }

    const port = Number(process.env.DB_PORT || 5432);
    if (!connectionString && (!Number.isInteger(port) || port < 1 || port > 65535)) {
      throw new Error("DB_PORT deve ser um número entre 1 e 65535.");
    }

    pool = new pg.Pool({
      ...(connectionString
        ? { connectionString }
        : {
            host: process.env.DB_HOST,
            port,
            user: process.env.DB_USER,
            password: process.env.DB_PASSWORD,
            database: process.env.DB_NAME,
          }),
      ssl: process.env.PGSSL === "false" ? false : { rejectUnauthorized: false },
      max: 4,
    });
  }
  return pool;
}

export async function query(sql, params = []) {
  const { rows } = await getPool().query(sql, params);
  return rows;
}

// Grava de forma atômica (arquivo temporário + rename) para nunca deixar JSON pela metade.
export async function salvar(modulo, nome, dados, meta = {}) {
  const dir = path.join(DADOS_DIR, modulo);
  await mkdir(dir, { recursive: true });
  const destino = path.join(dir, `${nome}.json`);
  const conteudo = {
    atualizado_em: new Date().toISOString(),
    total: Array.isArray(dados) ? dados.length : undefined,
    ...meta,
    dados,
  };
  await writeFile(`${destino}.tmp`, JSON.stringify(conteudo, null, 2));
  await rename(`${destino}.tmp`, destino);
  console.log(`[armazem] ${modulo}/${nome}.json → ${conteudo.total ?? 1} registro(s)`);
}

export async function fecharPool() {
  if (pool) await pool.end();
  pool = undefined;
}

export function mesAtual() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function validarPeriodoArmazenavel(mes, agora = new Date()) {
  if (typeof mes !== "string" || !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(mes) || mes.startsWith("0000")) {
    throw new Error("Mês inválido. Use o formato YYYY-MM.");
  }

  const mesAtual = `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, "0")}`;
  const inicio = new Date(agora.getFullYear(), agora.getMonth() - 11, 1);
  const primeiroMes = `${inicio.getFullYear()}-${String(inicio.getMonth() + 1).padStart(2, "0")}`;
  if (mes < primeiroMes || mes > mesAtual) {
    throw new Error(`O período armazenado deve estar entre ${primeiroMes} e ${mesAtual}.`);
  }
}

export function intervaloDoMes(mes = mesAtual()) {
  const [a, m] = mes.split("-").map(Number);
  const ultimo = new Date(a, m, 0).getDate();
  return { start: `${mes}-01`, end: `${mes}-${String(ultimo).padStart(2, "0")}` };
}

// Executa uma vez ou, com --watch[=minutos], repete a atualização periodicamente.
export async function executar(nome, atualizar) {
  const arg = process.argv.find((a) => a.startsWith("--watch"));
  const rodar = async () => {
    const t = Date.now();
    try {
      await atualizar();
      console.log(`[armazem] ${nome} atualizado em ${((Date.now() - t) / 1000).toFixed(1)}s`);
    } catch (e) {
      console.error(`[armazem] erro ao atualizar ${nome}:`, e.message);
      process.exitCode = 1;
    }
  };
  await rodar();
  if (!arg) return fecharPool();
  const minutos = Number(arg.split("=")[1] ?? process.env.ARMAZEM_INTERVALO_MIN ?? 5);
  console.log(`[armazem] ${nome}: atualizando a cada ${minutos} min`);
  setInterval(rodar, minutos * 60_000);
}

export const ehPrincipal = (url) => process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(url);
