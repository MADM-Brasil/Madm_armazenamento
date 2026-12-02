// Discadora (Olos): ligações "Nao tabulada - tempo excedido" por agente/supervisor.
// Uso: node armazem/metricas_discadora.js [--start=YYYY-MM-DD --end=YYYY-MM-DD] [--equipe=X] [--colaborador=Y] [--watch[=minutos]]
import { query, salvar, executar, ehPrincipal, intervaloDoMes } from "../bd/db.js";

const MODULO = "metricas_discadora";
const INICIO_JANELA = "DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months'";
const FIM_JANELA = "DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month'";

function montarSql({ equipe, colaborador }) {
  const params = [];
  let filtros = "";
  if (equipe && equipe.toLowerCase() !== "todas") {
    params.push(equipe);
    filtros += `\n  AND LOWER(TRIM(c.nome_equipe)) = LOWER(TRIM($${params.length + 2}))`;
  }
  if (colaborador && colaborador.toLowerCase() !== "todos") {
    params.push(colaborador);
    filtros += `\n  AND LOWER(TRIM(c.nome)) = LOWER(TRIM($${params.length + 2}))`;
  }
  const sql = `
SELECT
  COALESCE(NULLIF(TRIM(c.nome), ''), '(SEM NOME)')         AS agente,
  COALESCE(NULLIF(TRIM(c.nome_equipe), ''), '(SEM EQUIPE)') AS supervisor,
  COUNT(*)::int                                            AS total_nao_tabuladas
FROM madm.view_base_olos_temp b
INNER JOIN core.colaboradores c ON c.nome = b.agent_name
WHERE b.qualification_name = 'Nao tabulada - tempo excedido'
  AND b.call_date >= GREATEST($1::date, ${INICIO_JANELA}::date)
  AND b.call_date < LEAST($2::date + 1, ${FIM_JANELA}::date)${filtros}
GROUP BY c.nome, c.nome_equipe
ORDER BY total_nao_tabuladas DESC, agente`;
  return { sql, extras: params };
}

const arg = (n) => process.argv.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("=");

export async function atualizar(opcoes = {}) {
  const padrao = intervaloDoMes();
  const start = opcoes.start ?? arg("start") ?? padrao.start;
  const end = opcoes.end ?? arg("end") ?? padrao.end;
  const equipe = opcoes.equipe ?? arg("equipe");
  const colaborador = opcoes.colaborador ?? arg("colaborador");

  const { sql, extras } = montarSql({ equipe, colaborador });
  const rows = await query(sql, [start, end, ...extras]);
  await salvar(MODULO, "nao_tabuladas", rows, {
    start, end, equipe: equipe ?? "todas", colaborador: colaborador ?? "todos",
  });
  return rows;
}

if (ehPrincipal(import.meta.url)) executar(MODULO, () => atualizar());
