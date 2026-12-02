import assert from "node:assert/strict";
import test from "node:test";
import {
  gerarCsv,
  montarLinhasRelatorio,
  obterPeriodo,
  obterPeriodosDisponiveis,
  selecionarPeriodo,
} from "../router/relatorio.js";

test("aceita seleção do período e mantém compatibilidade com --mes", () => {
  assert.equal(obterPeriodo(["--periodo=2026-11"]), "2026-11");
  assert.equal(obterPeriodo(["--mes=2026-10"]), "2026-10");
});

test("rejeita período inválido ou parâmetros de período conflitantes", () => {
  assert.throws(() => obterPeriodo(["--periodo=2026-13"]), /Mês inválido/);
  assert.throws(
    () => obterPeriodo(["--periodo=2026-11", "--mes=2026-10"]),
    /apenas um período/
  );
});

test("obtém períodos disponíveis sem duplicatas e limita a janela aos últimos 12 meses", async () => {
  let sqlExecutado;
  const periodos = await obterPeriodosDisponiveis(async (sql) => {
    sqlExecutado = sql;
    return [
      { periodo: "2026-11" },
      { periodo: "2026-10" },
      { periodo: "2026-11" },
    ];
  });

  assert.deepEqual(periodos, ["2026-11", "2026-10"]);
  assert.ok(sqlExecutado.includes("periodo >= DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months'"));
  assert.ok(sqlExecutado.includes("periodo < DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month'"));
});

test("seleciona o período escolhido na lista de disponíveis", async () => {
  const periodo = await selecionarPeriodo(["2026-11", "2026-10"], async () => "2");

  assert.equal(periodo, "2026-10");
});

test("separa ganhos e protocolados e totaliza as métricas por equipe", () => {
  const linhas = montarLinhasRelatorio({
    colaboradores: [
      {
        colaborador_id: 1,
        email: "ana@example.com",
        nome: 'Ana "Silva"',
        nome_equipe: "Equipe; Norte",
        cargo: "Assessora",
        status: "Ativo",
        unidade_id: 1,
        classificacao_operacional: "Destaque",
      },
      { colaborador_id: 2, nome: "Bruno", nome_equipe: "Equipe; Norte" },
    ],
    assinaturas: [{ colaborador_id: 1, assinados: 2 }],
    resultados: [
      { colaborador_id: 1, ganhos: 2, protocolados: 1, perdidos: 1 },
      { colaborador_id: 2, ganhos: 3, protocolados: 2, perdidos: 3 },
    ],
  });
  const csv = gerarCsv(linhas);
  const linhaEquipe = linhas[linhas.length - 1];

  assert.equal(linhas[0].assinados, 2);
  assert.equal(linhas[0].ganhos, 2);
  assert.equal(linhas[0].protocolados, 1);
  assert.equal(linhas[1].perdidos, 3);
  assert.equal(linhaEquipe.tipo, "Equipe");
  assert.equal(linhaEquipe.ganhos, 5);
  assert.equal(linhaEquipe.protocolados, 3);
  assert.equal(linhaEquipe.perdidos, 4);
  assert.equal(linhaEquipe.assinados, undefined);
  assert.match(csv, /"Ganhos";"Protocolados";"Perdidos"/);
  assert.doesNotMatch(csv, /Classificação operacional/);
  assert.match(csv, /"ana@example\.com"/);
  assert.match(csv, /"Equipe";"Equipe; Norte";"";"Equipe; Norte";"";"";"";"";"5";"3";"4"/);
});

test("adiciona ao relatório colaboradores que não constam na métrica mensal", () => {
  const linhas = montarLinhasRelatorio({
    colaboradores: [{ colaborador_id: 1, nome: "Ana", nome_equipe: "Equipe A" }],
    assinaturas: [{ colaborador_id: 2, nome: "Bruno", nome_equipe: "Equipe B", assinados: 4 }],
    resultados: [{
      colaborador_id: 2,
      nome: "Bruno",
      nome_equipe: "Equipe B",
      ganhos: 3,
      protocolados: 1,
      perdidos: 1,
    }],
  });

  assert.equal(linhas.find((linha) => linha.nome === "Bruno").assinados, 4);
  assert.equal(linhas.find((linha) => linha.nome === "Bruno").ganhos, 3);
  assert.equal(linhas.find((linha) => linha.nome === "Bruno").protocolados, 1);
  assert.equal(linhas.find((linha) => linha.tipo === "Equipe" && linha.nome === "Equipe B").perdidos, 1);
});

test("completa e-mail e status ausentes com os dados das métricas", () => {
  const linhas = montarLinhasRelatorio({
    colaboradores: [{
      colaborador_id: 3,
      nome: "Carla",
      email: "",
      nome_equipe: "Equipe C",
      cargo: "Assessora",
      status: null,
    }],
    assinaturas: [{
      colaborador_id: 3,
      nome: "Carla",
      email: "carla@example.com",
      nome_equipe: "Equipe C",
      cargo: "Assessora",
      status: "Desativado",
      assinados: 2,
    }],
    resultados: [],
  });
  const carla = linhas.find((linha) => linha.nome === "Carla");

  assert.equal(carla.email, "carla@example.com");
  assert.equal(carla.status, "Desativado");
  assert.equal(carla.assinados, 2);
});

test("exclui os cargos e as equipes configurados antes de totalizar o relatório", () => {
  const cargosExcluidos = [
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
  ];
  const equipesExcluidas = [
    "Coordenacao Closer",
    "Departamento Backoffice",
    "Diretoria",
    "Departamento Marketing",
    "Departamento Comercial",
    "Equipe Erika",
    "Equipe Leonardo",
    "Equipe Leticia",
    "Equipe Michael",
    "Equipe Erica",
    "Equipe Thales",
    "Equipe Yuri",
    "Equipe Rodolfo",
    "Equipe Jennifer",
    "Equipe Natalia",
    "Equipe Maria Eduarda",
    "Equipe Reciclagem",
    "",
    "Equipe",
    "Equipe Camila",
    "Sales Ops",
    "Equipe Elizandra",
    "Equipe Bruno Abreu",
    "Equipe Lucas Magno",
    "Equipe SP1",
    "Equipe Marcia",
    "Equipe Lucilene",
    "backoffice",
    "Equipe Debora",
    "Equipe Curitiba",
    "Equipe Gabriela Toledo",
    "Equipe SP01",
    "Equipe Adriele",
    "Equipe Toledo",
    "equipe Tatiane",
    "Equipe Treinamento",
    "Equipe Leticia Mathias",
  ];
  const colaboradores = [
    { colaborador_id: 1, nome: "Incluído", cargo: "Assessora", nome_equipe: "Equipe Norte" },
    ...cargosExcluidos.map((cargo, indice) => ({
      colaborador_id: indice + 2,
      nome: `Cargo excluído ${cargo}`,
      cargo: cargo === "analista juridico" ? "Analista Jurídico" : cargo,
      nome_equipe: "Equipe Norte",
    })),
    ...equipesExcluidas.map((nome_equipe, indice) => ({
      colaborador_id: cargosExcluidos.length + indice + 2,
      nome: `Equipe excluída ${indice}`,
      cargo: "Assessora",
      nome_equipe,
    })),
  ];
  const resultados = colaboradores.map(({ colaborador_id, nome, cargo, nome_equipe }) => ({
    colaborador_id,
    nome,
    cargo,
    nome_equipe,
    ganhos: 1,
    protocolados: 1,
    perdidos: 1,
  }));
  const linhas = montarLinhasRelatorio({ colaboradores, assinaturas: [], resultados });

  assert.deepEqual(linhas.map((linha) => linha.nome), ["Incluído", "Equipe Norte"]);
  assert.equal(linhas[0].ganhos, 1);
  assert.equal(linhas[0].protocolados, 1);
  assert.equal(linhas[0].perdidos, 1);
  assert.equal(linhas[1].ganhos, 1);
  assert.equal(linhas[1].protocolados, 1);
  assert.equal(linhas[1].perdidos, 1);
});

test("gera apenas o cabeçalho quando não há colaboradores no mês", () => {
  const csv = gerarCsv([]);

  assert.equal(csv.split("\r\n").length, 2);
  assert.match(csv, /"Tipo";"Nome";"E-mail"/);
  assert.doesNotMatch(csv, /Classificação operacional/);
});
