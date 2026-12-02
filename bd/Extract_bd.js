// Extração local: node armazem/extractBD.js [--periodo=YYYY-MM] [--equipe=nome] [--colaborador=nome] [--watch[=minutos]]
import { query, salvar, executar, ehPrincipal, mesAtual, validarPeriodoArmazenavel } from "./db.js";

const CACHE_TTL = { ttlMs: 300_000, staleMs: 1_800_000 }; // 5min / 30min

const FUNIL_IN = `('JURIDICO AUDITORIA DE GANHO', 'AUDITORIA DE GANHO', 'PRO')`;
const ETAPAS_GANHO_IN = `('Venda ganha', 'AG PROTOCOLO', 'PROTOCOLADO', 'Processo finalizado')`;

export function getDateRangeFromPeriod(period) {
  if (typeof period !== "string" || !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(period) || period.startsWith("0000")) {
    throw new Error("Período inválido (formato YYYY-MM)");
  }
  const [year, month] = period.split('-').map(Number);
  if (!year || !month || month < 1 || month > 12) {
    throw new Error('Período inválido (formato YYYY-MM)');
  }
  const fmt = d =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const start = fmt(new Date(Date.UTC(year, month - 1, 1)));
  const end   = fmt(new Date(Date.UTC(year, month, 1)));
  return { start, end };
} 

class ExtractBD {
  constructor({ consultar = query, gravar = salvar, agora = Date.now } = {}) {
    this.consultar = consultar;
    this.gravar = gravar;
    this.agora = agora;
    this.cache = new Map();
    this.inflight = new Map();
  }

  /**
   * As 4 métricas em UMA query (scalar subqueries).
   * Original: 4 round-trips. Agora: 1.
   * `$1` = start (inclusivo), `$2` = end (exclusivo).
   * `$3` = colaborador (NULL = todos), `$4` = equipe (NULL = todas).
   */
  async getMetricsUncached({ colaborador, equipe, periodo }) {
    const { start, end } = getDateRangeFromPeriod(periodo);
    const sql = `
      SELECT
        (SELECT COUNT(*)
           FROM madm.view_app_emitidos_e_assinados e
           LEFT JOIN core.view_app_colaboradores c
                  ON e.consultor_responsavel_emissao = c.nome
          WHERE e.data_envio >= $1::date
            AND e.data_envio <  $2::date
            AND ($3::text IS NULL OR e.consultor_responsavel_emissao = $3)
            AND ($4::text IS NULL OR c.nome_equipe = $4)
        )::int AS emitidos,

        (SELECT COUNT(*)
           FROM madm.view_app_emitidos_e_assinados
          WHERE data_assinatura >= $1::date
            AND data_assinatura <  $2::date
            AND ($3::text IS NULL OR consultor_responsavel_assinatura = $3)
            AND ($4::text IS NULL OR equipe_responsavel_assinatura = $4)
        )::int AS assinados,

        (SELECT COUNT(*)
           FROM madm.view_app_kommo_leads l
           LEFT JOIN core.view_app_colaboradores c
                  ON l.lead_usuario_responsavel = c.nome
          WHERE l.data_ganho >= $1::date
            AND l.data_ganho <  $2::date
            AND l.funil_vendas IN ${FUNIL_IN}
            AND l.etapa_lead IN ${ETAPAS_GANHO_IN}
            AND ($3::text IS NULL OR l.lead_usuario_responsavel = $3)
            AND ($4::text IS NULL OR c.nome_equipe = $4)
        )::int AS ganhos,

        (SELECT COUNT(*)
           FROM madm.view_app_kommo_leads l
           LEFT JOIN core.view_app_colaboradores c
                  ON l.lead_usuario_responsavel = c.nome
          WHERE l.data_ganho >= $1::date
            AND l.data_ganho <  $2::date
            AND l.funil_vendas IN ${FUNIL_IN}
            AND l.etapa_lead = 'Venda perdida'
            AND ($3::text IS NULL OR l.lead_usuario_responsavel = $3)
            AND ($4::text IS NULL OR c.nome_equipe = $4)
        )::int AS perdidos
    `;

    const rows = await this.consultar(
      sql,
      [start, end, colaborador || null, equipe || null],
    );
    const r = rows[0] ?? {};
    return {
      emitidos:  Number(r.emitidos)  || 0,
      assinados: Number(r.assinados) || 0,
      ganhos:    Number(r.ganhos)    || 0,
      perdidos:  Number(r.perdidos)  || 0,
      periodo,
      ...(colaborador && { colaborador }),
      ...(equipe && { equipe }),
    };
  }

  /**
   * Versão pública — cache de 5 min, fallback de até 30 min e singleflight.
   * Chave determinística por periodo/colaborador/equipe.
   */
  async getMetrics({ colaborador, equipe, periodo } = {}) {
    if (!periodo) {
      throw new Error('Período é obrigatório (formato YYYY-MM)');
    }
    getDateRangeFromPeriod(periodo);
    const key = JSON.stringify([periodo, equipe || null, colaborador || null]);
    const cached = this.cache.get(key);
    if (cached && this.agora() - cached.at < CACHE_TTL.ttlMs) return { ...cached.value };
    let pending = this.inflight.get(key);
    if (!pending) {
      pending = this.getMetricsUncached({ colaborador, equipe, periodo })
        .then(value => {
          this.cache.delete(key);
          this.cache.set(key, { value, at: this.agora() });
          if (this.cache.size > 100) this.cache.delete(this.cache.keys().next().value);
          return value;
        })
        .catch(error => {
          if (cached && this.agora() - cached.at < CACHE_TTL.staleMs) return cached.value;
          throw error;
        })
        .finally(() => this.inflight.delete(key));
      this.inflight.set(key, pending);
    }
    return { ...await pending };
  } 

  // ── Compat shim: outros arquivos podem ainda chamar os 4 métodos ──────────
  // Cada um agora passa por getMetrics (cache hit) e devolve só o campo.
  // NÃO chamam analyticsQuery direto — economiza round-trips em cascata.
  async getEmitidosCount(opts)  { return (await this.getMetrics(opts)).emitidos;  }
  async getAssinadosCount(opts) { return (await this.getMetrics(opts)).assinados; }
  async getGanhosCount(opts)    { return (await this.getMetrics(opts)).ganhos;    }
  async getPerdidosCount(opts)  { return (await this.getMetrics(opts)).perdidos;  }
}

const instance = new ExtractBD();
export default instance;
export { ExtractBD };
// Atualizações forçam leitura do banco: nunca gravam um cache antigo como extração nova.
export async function atualizar(opts = {}, service = instance) {
  const argumento = nome => process.argv.find(a => a.startsWith(`--${nome}=`))?.slice(nome.length + 3);
  const filtros = {
    periodo: opts.periodo ?? argumento("periodo") ?? mesAtual(),
    equipe: opts.equipe ?? argumento("equipe"),
    colaborador: opts.colaborador ?? argumento("colaborador"),
  };
  validarPeriodoArmazenavel(filtros.periodo);
  const metrics = await service.getMetricsUncached(filtros);
  await service.gravar("extractBD", "atual", metrics, filtros);
  return metrics;
}

if (ehPrincipal(import.meta.url)) executar("extractBD", () => atualizar());
