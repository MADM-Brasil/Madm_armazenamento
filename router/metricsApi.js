import { createServer } from "node:http";
import { timingSafeEqual, randomUUID } from "node:crypto";
import { getPool } from "../bd/db.js";

const MAX_BODY_BYTES = 16 * 1_048_576;
const DEFAULT_STATEMENT_TIMEOUT_MS = 60_000;
const MAX_SESSIONS = 8;
const SESSION_IDLE_TIMEOUT_MS = 5 * 60_000;

const sessions = new Map();

export function validateReadOnlyQuery(sql) {
  if (typeof sql !== "string" || sql.length === 0 || sql.length > 200_000) {
    return false;
  }
  if (sql.includes(";")) return false;
  return /^\s*(SELECT|WITH)\b/i.test(sql);
}

export function validateSessionStatement(sql) {
  if (typeof sql !== "string" || sql.length === 0 || sql.length > 200_000 || sql.includes(";")) {
    return false;
  }
  const statement = sql.trim();
  return /^(SELECT|WITH)\b/i.test(statement)
    || /^BEGIN\s+(?:ISOLATION LEVEL REPEATABLE READ\s+)?READ ONLY$/i.test(statement)
    || /^(COMMIT|ROLLBACK)$/i.test(statement)
    || /^SET LOCAL statement_timeout\s*=\s*'\d+ms'$/i.test(statement);
}

function respond(res, status, payload) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(payload));
}

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      const error = new Error("Corpo da requisição excede o limite.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("JSON inválido.");
    error.statusCode = 400;
    throw error;
  }
}

function isAuthorized(req, expectedToken) {
  const authorization = req.headers.authorization || "";
  const match = /^Bearer\s+(.+)$/i.exec(authorization);
  if (!match) return false;
  const provided = Buffer.from(match[1]);
  const expected = Buffer.from(expectedToken);
  return provided.length === expected.length && timingSafeEqual(provided, expected);
}

function validateParams(params) {
  return params === undefined || Array.isArray(params);
}

function serializeError(error) {
  const code = typeof error?.code === "string" ? error.code : undefined;
  const transient = code?.startsWith("08") || ["ETIMEDOUT", "57P01", "57P02", "57P03"].includes(code);
  return {
    status: transient ? 503 : 500,
    body: {
      error: "Falha ao consultar métricas no armazenamento.",
      ...(code ? { code } : {}),
    },
  };
}

async function executeQuery(sql, params, statementTimeoutMs) {
  if (!validateReadOnlyQuery(sql) || !validateParams(params)) {
    const error = new Error("Consulta inválida.");
    error.statusCode = 400;
    throw error;
  }
  const timeout = statementTimeoutMs === undefined
    ? DEFAULT_STATEMENT_TIMEOUT_MS
    : Number(statementTimeoutMs);
  if (!Number.isInteger(timeout) || timeout < 1 || timeout > 300_000) {
    const error = new Error("Tempo limite de consulta inválido.");
    error.statusCode = 400;
    throw error;
  }

  const client = await getPool().connect();
  let inTransaction = false;
  try {
    await client.query("BEGIN READ ONLY");
    inTransaction = true;
    await client.query(`SET LOCAL statement_timeout = '${timeout}ms'`);
    const result = await client.query({ text: sql, values: params || [] });
    await client.query("COMMIT");
    inTransaction = false;
    return result;
  } catch (error) {
    if (inTransaction) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        console.error("[api metricas] falha ao reverter consulta:", rollbackError.message);
      }
    }
    throw error;
  } finally {
    client.release();
  }
}

async function createSession() {
  if (sessions.size >= MAX_SESSIONS) {
    const error = new Error("Limite de sessões de métricas atingido.");
    error.statusCode = 503;
    throw error;
  }
  const client = await getPool().connect();
  const id = randomUUID();
  sessions.set(id, { client, lastActivityAt: Date.now(), inTransaction: false, busy: false });
  return id;
}

async function closeSession(id) {
  const session = sessions.get(id);
  if (!session) return false;
  sessions.delete(id);
  if (session.inTransaction) {
    try {
      await session.client.query("ROLLBACK");
    } catch (error) {
      console.warn("[api metricas] rollback da sessão falhou:", error.message);
    }
  }
  session.client.release();
  return true;
}

async function expireSessions() {
  const expired = [];
  const cutoff = Date.now() - SESSION_IDLE_TIMEOUT_MS;
  for (const [id, session] of sessions) {
    if (!session.busy && session.lastActivityAt < cutoff) expired.push(id);
  }
  await Promise.all(expired.map((id) => closeSession(id)));
}

async function executeSessionStatement(id, sql, params) {
  const session = sessions.get(id);
  if (!session) {
    const error = new Error("Sessão de métricas não encontrada ou expirada.");
    error.statusCode = 404;
    throw error;
  }
  if (!validateSessionStatement(sql) || !validateParams(params)) {
    const error = new Error("Comando de sessão inválido.");
    error.statusCode = 400;
    throw error;
  }

  const statement = sql.trim();
  const beginsTransaction = /^BEGIN\b/i.test(statement);
  if (beginsTransaction && session.inTransaction) {
    const error = new Error("A sessão já possui uma transação ativa.");
    error.statusCode = 409;
    throw error;
  }

  session.lastActivityAt = Date.now();
  session.busy = true;
  try {
    const result = await session.client.query({ text: sql, values: params || [] });
    if (beginsTransaction) session.inTransaction = true;
    if (/^(COMMIT|ROLLBACK)$/i.test(statement)) session.inTransaction = false;
    return result;
  } finally {
    session.busy = false;
    session.lastActivityAt = Date.now();
  }
}

export function iniciarApiMetricas() {
  const token = String(process.env.MADM_ARMAZENAMENTO_API_TOKEN || "");
  if (!token) {
    console.warn("[api metricas] API desativada: configure MADM_ARMAZENAMENTO_API_TOKEN.");
    return null;
  }
  if (token.length < 32) {
    throw new Error("MADM_ARMAZENAMENTO_API_TOKEN deve ter ao menos 32 caracteres.");
  }

  const rawPort = Number(process.env.MADM_ARMAZENAMENTO_API_PORT || 3008);
  if (!Number.isInteger(rawPort) || rawPort < 1 || rawPort > 65535) {
    throw new Error("MADM_ARMAZENAMENTO_API_PORT deve estar entre 1 e 65535.");
  }
  const host = process.env.MADM_ARMAZENAMENTO_API_HOST || "0.0.0.0";

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    if (req.method === "GET" && url.pathname === "/health") {
      return respond(res, 200, { ok: true });
    }
    if (!isAuthorized(req, token)) {
      return respond(res, 401, { error: "Não autorizado." });
    }

    try {
      await expireSessions();
      if (req.method === "POST" && url.pathname === "/api/metrics/query") {
        const body = await readJson(req);
        const result = await executeQuery(body.sql, body.params, body.statementTimeoutMs);
        return respond(res, 200, { rows: result.rows, rowCount: result.rowCount });
      }
      if (req.method === "POST" && url.pathname === "/api/metrics/session") {
        await readJson(req);
        const id = await createSession();
        return respond(res, 201, { sessionId: id });
      }

      const sessionMatch = /^\/api\/metrics\/session\/([0-9a-f-]+)$/.exec(url.pathname);
      if (sessionMatch && req.method === "POST") {
        const body = await readJson(req);
        const result = await executeSessionStatement(sessionMatch[1], body.sql, body.params);
        return respond(res, 200, { rows: result.rows, rowCount: result.rowCount });
      }
      if (sessionMatch && req.method === "DELETE") {
        const closed = await closeSession(sessionMatch[1]);
        return respond(res, closed ? 200 : 404, { closed });
      }
      return respond(res, 404, { error: "Rota não encontrada." });
    } catch (error) {
      if (error.statusCode) return respond(res, error.statusCode, { error: error.message });
      const failure = serializeError(error);
      console.error("[api metricas] erro de consulta:", error.message);
      return respond(res, failure.status, failure.body);
    }
  });

  const cleanupTimer = setInterval(() => {
    expireSessions().catch((error) => {
      console.error("[api metricas] falha ao limpar sessões expiradas:", error.message);
    });
  }, 15_000);
  cleanupTimer.unref();
  server.on("close", () => clearInterval(cleanupTimer));
  server.on("error", (error) => {
    console.error("[api metricas] falha no servidor HTTP:", error.message);
    process.exitCode = 1;
  });
  server.listen(rawPort, host, () => {
    console.log(`[api metricas] ouvindo em ${host}:${rawPort}`);
  });
  return server;
}
