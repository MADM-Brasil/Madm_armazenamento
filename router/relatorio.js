// Gera um CSV com os resultados mensais dos colaboradores.
// Uso: node router/relatorio.js [--periodo=YYYY-MM]
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { loadEnvFile } from "node:process";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { atualizar as atualizarColaboradores } from "./colaboradores.js";
import { getDateRangeFromPeriod } from "../bd/Extract_bd.js";
import { ehPrincipal, fecharPool, mesAtual, query } from "../bd/db.js";

const DIRETORIO_PROJETO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIRETORIO_ARMAZEM = path.join(DIRETORIO_PROJETO, "armazem");
const valorNormalizado = (valor) =>
  String(valor ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .toLowerCase();
const CARGOS_EXCLUIDOS = new Set([
  "desativado",
  "assistente",
  "analista juridico",
  "gestor de projetos",
  "analista",
  "analista de discadora",
  "coordenador",
  "salesops",
  "ceo",
  "analista de crm",
  "desenvolvedor",
  "diretora",
  "analista de dados",
  "desenvolvedor make",
].map(valorNormalizado));
const EQUIPES_EXCLUIDAS = new Set([
  "coordenacao closer",
  "departamento backoffice",
  "diretoria",
  "departamento marketing",
  "departamento comercial",
  "equipe erika",
  "equipe leonardo",
  "equipe leticia",
  "equipe michael",
  "equipe erica",
  "equipe thales",
  "equipe yuri",
  "equipe rodolfo",
  "equipe jennifer",
  "equipe natalia",
  "equipe maria eduarda",
  "equipe reciclagem",
  "",
  "equipe",
  "equipe camila",
  "sales ops",
  "equipe elizandra",
  "equipe bruno abreu",
  "equipe lucas magno",
  "equipe sp1",
  "equipe marcia",
  "equipe lucilene",
  "backoffice",
  "equipe debora",
  "equipe curitiba",
  "equipe gabriela toledo",
  "equipe sp01",
  "equipe adriele",
  "equipe toledo",
  "equipe Tatiane",  //Provisório
  "Equipe Treinamento",   //Provisório
  "Equipe Leticia Mathias"   //Provisório
].map(valorNormalizado));
const COLUNAS = [
  ["Tipo", "tipo"],
  ["Nome", "nome"],
  ["E-mail", "email"],
  ["Equipe", "equipe"],
  ["Cargo", "cargo"],
  ["Status", "status"],
  ["Unidade", "unidade_id"],
  ["Assinados", "assinados"],
  ["Ganhos", "ganhos"],
  ["Protocolados", "protocolados"],
  ["Perdidos", "perdidos"],
];

const SQL_ASSINADOS = `
SELECT
  a.consultor_responsavel_assinatura_id AS colaborador_id,
  COALESCE(c.nome, 'Colaborador #' || a.consultor_responsavel_assinatura_id::text, 'Sem responsável') AS nome,
  c.email,
  COALESCE(c.nome_equipe, v.equipe_responsavel_assinatura) AS nome_equipe,
  c.cargo,
  c.status,
  COUNT(*)::int AS assinados
FROM core.view_assinados v
JOIN core.assinaturas a
  ON a.assinatura_id = v.assinatura_id
LEFT JOIN core.colaboradores c
  ON c.colaborador_id = a.consultor_responsavel_assinatura_id
WHERE v.data_assinatura >= $1::date
  AND v.data_assinatura < $2::date
  AND UPPER(TRIM(v.produto)) = 'AUXILIO ACIDENTE'
GROUP BY
  a.consultor_responsavel_assinatura_id,
  c.nome,
  c.email,
  c.nome_equipe,
  v.equipe_responsavel_assinatura,
  c.cargo,
  c.status`;

const SQL_GANHOS_PROTOCOLADOS_E_PERDIDOS = `
SELECT
  d.responsavel_id AS colaborador_id,
  COALESCE(c.nome, 'Colaborador #' || d.responsavel_id::text, 'Sem responsável') AS nome,
  c.email,
  c.nome_equipe,
  c.cargo,
  c.status,
  COUNT(*) FILTER (
    WHERE v.data_ganho >= $1::date
      AND v.data_ganho < $2::date
      AND UPPER(TRIM(v.etapa)) <> 'VENDA PERDIDA'
  )::int AS ganhos,
  COUNT(*) FILTER (
    WHERE v.data_ganho >= $1::date
      AND v.data_ganho < $2::date
      AND UPPER(TRIM(v.etapa)) = 'PROTOCOLADO'
  )::int AS protocolados,
  COUNT(*) FILTER (
    WHERE v.data_perda >= $1::date
      AND v.data_perda < $2::date
      AND UPPER(TRIM(v.etapa)) = 'VENDA PERDIDA'
  )::int AS perdidos
FROM core.view_app_juridico_auditoria v
LEFT JOIN core.deals d
  ON d.deal_id = v.deal_id
LEFT JOIN core.colaboradores c
  ON c.colaborador_id = d.responsavel_id
WHERE (
    (
      v.data_ganho >= $1::date
      AND v.data_ganho < $2::date
      AND UPPER(TRIM(v.etapa)) <> 'VENDA PERDIDA'
    )
    OR (
      v.data_perda >= $1::date
      AND v.data_perda < $2::date
      AND UPPER(TRIM(v.etapa)) = 'VENDA PERDIDA'
    )
  )
GROUP BY d.responsavel_id, c.nome, c.email, c.nome_equipe, c.cargo, c.status`;

const SQL_PERIODOS_DISPONIVEIS = `
SELECT DISTINCT TO_CHAR(DATE_TRUNC('month', periodo), 'YYYY-MM') AS periodo
FROM (
  SELECT v.data_assinatura AS periodo
  FROM core.view_assinados v
  WHERE v.data_assinatura IS NOT NULL
    AND UPPER(TRIM(v.produto)) = 'AUXILIO ACIDENTE'

  UNION ALL

  SELECT v.data_ganho AS periodo
  FROM core.view_app_juridico_auditoria v
  WHERE v.data_ganho IS NOT NULL
    AND UPPER(TRIM(v.etapa)) <> 'VENDA PERDIDA'

  UNION ALL

  SELECT v.data_perda AS periodo
  FROM core.view_app_juridico_auditoria v
  WHERE v.data_perda IS NOT NULL
    AND UPPER(TRIM(v.etapa)) = 'VENDA PERDIDA'
) periodos
WHERE periodo >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months'
  AND periodo < DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month'
ORDER BY periodo DESC`;

function validarMes(mes) {
  if (typeof mes !== "string" || !/^[0-9]{4}-(0[1-9]|1[0-2])$/.test(mes) || mes.startsWith("0000")) {
    throw new Error("Mês inválido. Use o formato YYYY-MM.");
  }
}

export async function obterPeriodosDisponiveis(consultar = query) {
  const linhas = await consultar(SQL_PERIODOS_DISPONIVEIS);
  const periodos = [...new Set(linhas.map(({ periodo }) => periodo))];
  for (const periodo of periodos) validarMes(periodo);
  return periodos;
}

export async function selecionarPeriodo(periodos, perguntar) {
  const opcoes = [...new Set(periodos)];
  if (opcoes.length === 0) {
    throw new Error("Nenhum mês disponível para gerar o relatório.");
  }
  for (const periodo of opcoes) validarMes(periodo);

  console.log("Períodos disponíveis:");
  opcoes.forEach((periodo, indice) => {
    const nomeMes = new Intl.DateTimeFormat("pt-BR", {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${periodo}-01T00:00:00Z`));
    console.log(`  ${indice + 1}) ${nomeMes} (${periodo})`);
  });

  while (true) {
    const resposta = (await perguntar("Selecione o número do período ou informe YYYY-MM: ")).trim();
    const indice = Number(resposta) - 1;
    if (/^[0-9]+$/.test(resposta) && Number.isInteger(indice) && indice >= 0 && indice < opcoes.length) {
      return opcoes[indice];
    }
    if (opcoes.includes(resposta)) return resposta;
    console.log("Seleção inválida. Escolha um número da lista ou informe um período listado.");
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

const nomeNormalizado = (nome) => String(nome ?? "").trim().toLowerCase();
const colaboradorIncluido = (colaborador) =>
  !CARGOS_EXCLUIDOS.has(valorNormalizado(colaborador.cargo)) &&
  !EQUIPES_EXCLUIDAS.has(valorNormalizado(colaborador.nome_equipe));
const chaveColaborador = (colaborador) =>
  colaborador.colaborador_id == null
    ? `nome:${nomeNormalizado(colaborador.nome ?? colaborador.colaborador_chave)}`
    : `id:${colaborador.colaborador_id}`;

function incluirColaboradoresComResultado(colaboradores, assinaturas, resultados) {
  const incluidos = colaboradores.map((colaborador) => ({ ...colaborador }));
  const indicesIncluidos = new Map(incluidos.map((colaborador, indice) => [chaveColaborador(colaborador), indice]));

  for (const resultado of [...assinaturas, ...resultados]) {
    const colaborador = {
      colaborador_id: resultado.colaborador_id,
      nome: resultado.nome,
      email: resultado.email,
      nome_equipe: resultado.nome_equipe,
      cargo: resultado.cargo,
      status: resultado.status,
    };
    const chave = chaveColaborador(colaborador);
    const indiceExistente = indicesIncluidos.get(chave);
    if (indiceExistente === undefined) {
      indicesIncluidos.set(chave, incluidos.length);
      incluidos.push(colaborador);
      continue;
    }

    const existente = incluidos[indiceExistente];
    const atualizado = { ...existente };
    for (const campo of ["nome", "email", "nome_equipe", "cargo", "status"]) {
      const atual = existente[campo];
      const novo = colaborador[campo];
      if ((atual == null || String(atual).trim() === "") && novo != null && String(novo).trim() !== "") {
        atualizado[campo] = novo;
      }
    }
    incluidos[indiceExistente] = atualizado;
  }

  return incluidos;
}

export function montarLinhasRelatorio({ colaboradores, assinaturas, resultados }) {
  colaboradores = incluirColaboradoresComResultado(colaboradores, assinaturas, resultados)
    .filter(colaboradorIncluido);
  const assinaturasPorColaborador = new Map(
    assinaturas.map((linha) => [chaveColaborador(linha), Number(linha.assinados) || 0])
  );
  const resultadosPorColaborador = new Map(
    resultados.map((linha) => [
      chaveColaborador(linha),
      {
        ganhos: Number(linha.ganhos) || 0,
        protocolados: Number(linha.protocolados) || 0,
        perdidos: Number(linha.perdidos) || 0,
      },
    ])
  );
  const resultadosPorEquipe = new Map();
  const linhasColaboradores = [...colaboradores]
    .sort((a, b) =>
      String(a.nome_equipe ?? "").localeCompare(String(b.nome_equipe ?? ""), "pt-BR") ||
      String(a.nome ?? "").localeCompare(String(b.nome ?? ""), "pt-BR")
    )
    .map((colaborador) => {
      const chave = chaveColaborador(colaborador);
      const resultado = resultadosPorColaborador.get(chave) ?? { ganhos: 0, protocolados: 0, perdidos: 0 };
      const equipe = String(colaborador.nome_equipe ?? "").trim() || "Sem equipe";
      const totalEquipe = resultadosPorEquipe.get(equipe) ?? { ganhos: 0, protocolados: 0, perdidos: 0 };
      totalEquipe.ganhos += resultado.ganhos;
      totalEquipe.protocolados += resultado.protocolados;
      totalEquipe.perdidos += resultado.perdidos;
      resultadosPorEquipe.set(equipe, totalEquipe);

      return {
        tipo: "Colaborador",
        nome: colaborador.nome,
        email: colaborador.email,
        equipe,
        cargo: colaborador.cargo,
        status: colaborador.status,
        unidade_id: colaborador.unidade_id,
        assinados: assinaturasPorColaborador.get(chave) ?? 0,
        ganhos: resultado.ganhos,
        protocolados: resultado.protocolados,
        perdidos: resultado.perdidos,
      };
    });

  const linhasEquipes = [...resultadosPorEquipe]
    .sort(([equipeA], [equipeB]) => equipeA.localeCompare(equipeB, "pt-BR"))
    .map(([equipe, resultado]) => ({
      tipo: "Equipe",
      nome: equipe,
      equipe,
      ganhos: resultado.ganhos,
      protocolados: resultado.protocolados,
      perdidos: resultado.perdidos,
    }));

  return [...linhasColaboradores, ...linhasEquipes];
}

export function obterPeriodo(argumentos = process.argv) {
  if (argumentos.some((argumento) => argumento === "--periodo" || argumento === "--mes")) {
    throw new Error("Informe o período no formato --periodo=YYYY-MM.");
  }

  const periodos = argumentos
    .filter((argumento) => argumento.startsWith("--periodo=") || argumento.startsWith("--mes="))
    .map((argumento) => argumento.slice(argumento.indexOf("=") + 1));
  const valoresUnicos = new Set(periodos);
  if (valoresUnicos.size > 1) {
    throw new Error("Informe apenas um período por execução.");
  }

  const periodo = periodos[0] ?? mesAtual();
  validarMes(periodo);
  return periodo;
}

export async function gerarRelatorio(opcoes = {}) {
  if (opcoes.periodo && opcoes.mes && opcoes.periodo !== opcoes.mes) {
    throw new Error("Informe apenas um período por execução.");
  }
  const periodo = opcoes.periodo ?? opcoes.mes ?? mesAtual();
  validarMes(periodo);

  const { doMes } = await atualizarColaboradores({ mes: periodo });
  const { start, end } = getDateRangeFromPeriod(periodo);
  const [assinaturas, resultados] = await Promise.all([
    query(SQL_ASSINADOS, [start, end]),
    query(SQL_GANHOS_PROTOCOLADOS_E_PERDIDOS, [start, end]),
  ]);
  const linhas = montarLinhasRelatorio({ colaboradores: doMes, assinaturas, resultados });
  const destino = path.join(DIRETORIO_ARMAZEM, `relatorio_colaboradores_${periodo}.csv`);
  const temporario = `${destino}.${process.pid}.tmp`;

  await mkdir(DIRETORIO_ARMAZEM, { recursive: true });
  await writeFile(temporario, gerarCsv(linhas), "utf8");
  await rename(temporario, destino);

  const totalColaboradores = linhas.filter((linha) => linha.tipo === "Colaborador").length;
  const totalEquipes = linhas.length - totalColaboradores;
  console.log(`[relatorio] ${totalColaboradores} colaborador(es) e ${totalEquipes} equipe(s) exportado(s) para ${destino}`);
  return { arquivo: destino, total: totalColaboradores, equipes: totalEquipes };
}

async function executar() {
  const envPath = path.join(DIRETORIO_PROJETO, ".env");
  if (existsSync(envPath)) loadEnvFile(envPath);

  try {
    const periodo = obterPeriodo();
    const periodoInformado = process.argv.some((argumento) =>
      argumento === "--periodo" ||
      argumento === "--mes" ||
      argumento.startsWith("--periodo=") ||
      argumento.startsWith("--mes=")
    );
    if (periodoInformado) {
      await gerarRelatorio({ periodo });
    } else {
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        throw new Error("A seleção do período exige um terminal interativo. Informe --periodo=YYYY-MM.");
      }
      const periodos = await obterPeriodosDisponiveis();
      const readline = createInterface({ input: process.stdin, output: process.stdout });
      try {
        const periodoSelecionado = await selecionarPeriodo(periodos, (pergunta) => readline.question(pergunta));
        await gerarRelatorio({ periodo: periodoSelecionado });
      } finally {
        readline.close();
      }
    }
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
