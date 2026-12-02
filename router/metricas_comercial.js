// Métricas comerciais: extração das bases usadas no cálculo, limitada aos últimos 12 meses quando têm datas.
// Cada consulta vira um arquivo em armazem/dados/metricas_comercial/<nome>.json
// Uso: node armazem/metricas_comercial.js [--so=deals,assinaturas] [--watch[=minutos]]
import { query, salvar, executar, ehPrincipal } from "../bd/db.js";

const MODULO = "metricas_comercial";
const INICIO_JANELA = "DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months'";
const FIM_JANELA = "DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month'";
const dataNaJanela = (coluna) =>
  `(${coluna} >= ${INICIO_JANELA} AND ${coluna} < ${FIM_JANELA})`;
const periodoNaJanela = (coluna) =>
  `(LEFT(TRIM(${coluna}::text), 7) >= TO_CHAR(${INICIO_JANELA}, 'YYYY-MM') ` +
  `AND LEFT(TRIM(${coluna}::text), 7) < TO_CHAR(${FIM_JANELA}, 'YYYY-MM'))`;
const algumCampoDeDataNaJanela = (alias, campos) =>
  `(${campos.map((campo) =>
    dataNaJanela(`NULLIF(to_jsonb(${alias}) ->> '${campo}', '')::date`)
  ).join(" OR ")})`;

export const CONSULTAS = {
  // 01. Momento de referência da extração
  as_of: `SELECT CURRENT_TIMESTAMP AS as_of`,

  // 02. Catálogo de colunas
  catalogo_colunas: `
SELECT table_schema, table_name, column_name, data_type, ordinal_position
FROM information_schema.columns
WHERE (table_schema, table_name) IN (
  ('core', 'colaboradores'), ('core', 'view_app_colaboradores'),
  ('core', 'produtos'), ('core', 'deals'),
  ('core', 'historico_movimentacoes'), ('core', 'assinaturas'),
  ('core', 'processos'), ('ops', 'crm_pipelines'), ('ops', 'crm_etapas'),
  ('core', 'view_emitidos'), ('core', 'view_assinados'),
  ('core', 'view_app_juridico_auditoria'), ('madm', 'view_base_olos_temp'),
  ('madm', 'view_app_emitidos_e_assinados'), ('madm', 'view_app_kommo_leads')
)
ORDER BY table_schema, table_name, ordinal_position`,

  // 03. Colaboradores usados na atribuição
  colaboradores_core: `
SELECT colaborador_id, nome, nome_equipe, cargo, departamento, unidade_id
FROM core.colaboradores
ORDER BY colaborador_id`,

  // 04. Cadastro para filtros / ligação por nome e e-mail
  colaboradores_view: `
SELECT colaborador_id, nome, email, nome_equipe, cargo,
       status, periodo, unidade_id,
       CASE unidade_id
         WHEN 1 THEN 'Osasco'
         WHEN 2 THEN 'Ribeirão Preto'
         WHEN 3 THEN 'Curitiba'
         ELSE NULL
       END AS unidade_nome
FROM core.view_app_colaboradores
WHERE ${periodoNaJanela("periodo")}
ORDER BY nome_equipe, nome`,

  // 05. Produtos
  produtos: `SELECT produto_id, nome_produto FROM core.produtos ORDER BY produto_id`,

  // 06. Negócios/leads
  deals: `
SELECT deal_id, hubspot_deal_id, crm_origem, is_deleted,
       produto_id, pipeline_id, etapa_id, closer_id, responsavel_id,
       created_at, data_criacao_deal, data_distribuicao_comercial,
       data_ganho, data_protocolo, data_perda, motivo_perda
FROM core.deals
WHERE ${[
    "created_at",
    "data_criacao_deal",
    "data_distribuicao_comercial",
    "data_ganho",
    "data_protocolo",
    "data_perda",
  ].map((campo) => dataNaJanela(campo)).join("\n   OR ")}
ORDER BY deal_id`,

  // 07. Histórico de movimentações
  historico_movimentacoes: `
SELECT movimentacao_id, deal_id, data_movimentacao, tipo_movimentacao,
       crm_origem, etapa_anterior_id, etapa_nova_id,
       responsavel_anterior_id, responsavel_novo_id,
       pipeline_anterior_id, pipeline_novo_id
FROM core.historico_movimentacoes
WHERE ${dataNaJanela("data_movimentacao")}
ORDER BY deal_id, data_movimentacao, movimentacao_id`,

  // 08. Assinaturas (inclui emissões — sem filtro de ASSINADO)
  assinaturas: `
SELECT assinatura_id, deal_id, hubspot_deal_id, lead_id, produto_id,
       tipo_emissao, status_assinatura, data_cancelamento,
       data_emissao, data_assinatura,
       consultor_responsavel_emissao_id, consultor_responsavel_assinatura_id,
       telefone
FROM core.assinaturas
WHERE ${[
    "data_cancelamento",
    "data_emissao",
    "data_assinatura",
  ].map((campo) => dataNaJanela(campo)).join("\n   OR ")}
ORDER BY assinatura_id`,

  // 09. Processos
  processos: `
SELECT deal_id, data_protocolo, numero_processo, numero_protocolo
FROM core.processos
WHERE ${dataNaJanela("data_protocolo")}
ORDER BY deal_id, data_protocolo`,

  // 10. Pipelines
  crm_pipelines: `SELECT pipeline_id, crm, nome_pipeline FROM ops.crm_pipelines ORDER BY crm, pipeline_id`,

  // 11. Etapas
  crm_etapas: `SELECT etapa_id, crm, nome_etapa FROM ops.crm_etapas ORDER BY crm, etapa_id`,

  // 12. Emissões de produção
  view_emitidos: `
SELECT v.*
FROM core.view_emitidos v
WHERE ${algumCampoDeDataNaJanela("v", ["data_emissao", "data_envio", "data_metrica"])}`,

  // 13. Assinaturas de produção
  view_assinados: `
SELECT v.*
FROM core.view_assinados v
WHERE ${algumCampoDeDataNaJanela("v", ["data_assinatura", "data_metrica"])}`,

  // 14. Jurídico (resolve etapa_lead/etapa)
  juridico_auditoria: `
SELECT v.*,
       CASE WHEN to_jsonb(v) ? 'etapa_lead'
            THEN to_jsonb(v) ->> 'etapa_lead'
            ELSE to_jsonb(v) ->> 'etapa'
       END AS etapa_resolvida_para_producao
FROM core.view_app_juridico_auditoria v
WHERE ${algumCampoDeDataNaJanela("v", [
    "created_at",
    "data_criacao_deal",
    "data_ganho",
    "data_protocolo",
    "data_perda",
    "data_metrica",
  ])}`,

  // 15. Ligações Olos
  ligacoes_olos: `
SELECT call_date, agent_name, equipe, campaign_name,
       lead_id, qualification_name, tma, number
FROM madm.view_base_olos_temp
WHERE ${dataNaJanela("call_date")}
ORDER BY call_date`,

  // 16. Fonte legada de emissões/assinaturas (extractBD.js)
  legado_emitidos_assinados: `
SELECT data_envio, data_assinatura,
       consultor_responsavel_emissao, consultor_responsavel_assinatura,
       equipe_responsavel_assinatura
FROM madm.view_app_emitidos_e_assinados
WHERE ${dataNaJanela("data_envio")}
   OR ${dataNaJanela("data_assinatura")}`,

  // 17. Fonte legada Kommo (extractBD.js)
  legado_kommo_leads: `
SELECT lead_usuario_responsavel, data_ganho, funil_vendas, etapa_lead
FROM madm.view_app_kommo_leads
WHERE ${dataNaJanela("data_ganho")}`,
};

export async function atualizar({ so } = {}) {
  so ??= process.argv.find((a) => a.startsWith("--so="))?.split("=")[1]?.split(",");
  const nomes = so?.length ? so : Object.keys(CONSULTAS);
  const falhas = [];
  // Sequencial: algumas bases são grandes; evita sobrecarregar o banco.
  for (const nome of nomes) {
    const sql = CONSULTAS[nome];
    if (!sql) { falhas.push(`${nome} (desconhecida)`); continue; }
    try {
      await salvar(MODULO, nome, await query(sql));
    } catch (e) {
      falhas.push(nome);
      console.error(`[armazem] ${MODULO}/${nome} falhou: ${e.message}`);
    }
  }
  if (falhas.length) throw new Error(`consultas com falha: ${falhas.join(", ")}`);
}

if (ehPrincipal(import.meta.url)) executar(MODULO, () => atualizar());
