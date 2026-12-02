// Colaboradores: lista do mês (com classificação operacional) + cadastro completo com unidade.
// Uso: node armazem/colaboradores.js [--mes=YYYY-MM] [--watch[=minutos]]
import { query, salvar, executar, ehPrincipal, mesAtual, validarPeriodoArmazenavel } from "../bd/db.js";

const MODULO = "colaboradores";

const SQL_COLABORADORES_MES = `
SELECT
    c.colaborador_id,
    COALESCE(c.email, m.email) AS email,
    COALESCE(c.nome, m.email) AS nome,
    c.nome_equipe,
    c.cargo,
    c.status,
    c.unidade_id,
    m.classificacao_operacional,
    m.data_metrica
FROM app_comissionamento.view_app_metricas_assessores m
LEFT JOIN core.view_app_colaboradores c
    ON LOWER(TRIM(c.email)) = LOWER(TRIM(m.email))
WHERE m.data_metrica::date = $1::date
    AND (c.nome_equipe IS NULL OR TRIM(c.nome_equipe) != '')
    AND (c.status IS NULL OR LOWER(TRIM(c.status)) != 'desativado')
    AND (c.cargo IS NULL OR LOWER(c.cargo) != 'desativado')
    AND (
        m.classificacao_operacional IS NOT NULL
        AND TRIM(m.classificacao_operacional) != ''
    )`;

const SQL_CADASTRO = `
SELECT
    c.*,
    CASE c.unidade_id
        WHEN 1 THEN 'Osasco'
        WHEN 2 THEN 'Ribeirão Preto'
        WHEN 3 THEN 'Curitiba'
        ELSE NULL
    END AS unidade_nome
FROM core.view_app_colaboradores c
WHERE LEFT(TRIM(c.periodo::text), 7) >= TO_CHAR(
        DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months',
        'YYYY-MM'
    )
    AND LEFT(TRIM(c.periodo::text), 7) < TO_CHAR(
        DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month',
        'YYYY-MM'
    )
ORDER BY c.nome_equipe, c.nome`;

export async function atualizar({ mes } = {}) {
  mes ??= process.argv.find((a) => a.startsWith("--mes="))?.split("=")[1] ?? mesAtual();
  validarPeriodoArmazenavel(mes);
  const dataMetrica = `${mes}-01`;
  const [doMes, cadastro] = await Promise.all([
    query(SQL_COLABORADORES_MES, [dataMetrica]),
    query(SQL_CADASTRO),
  ]);
  await salvar(MODULO, "colaboradores", doMes, { mes });
  await salvar(MODULO, "cadastro", cadastro);
  return { doMes, cadastro };
}

if (ehPrincipal(import.meta.url)) executar(MODULO, () => atualizar());
