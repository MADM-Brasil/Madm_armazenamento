import assert from "node:assert/strict";
import test from "node:test";
import { gerarCsv } from "../router/relatório.js";

test("gera CSV com colunas mensais, delimitador e valores escapados", () => {
  const csv = gerarCsv([{
    email: 'ana@example.com',
    nome: 'Ana "Silva"',
    nome_equipe: "Equipe; Norte",
    cargo: "Assessora",
    status: "Ativo",
    unidade_id: 1,
    classificacao_operacional: "Destaque",
    data_metrica: "2026-12-01",
  }]);

  assert.equal(
    csv,
    '\uFEFF"E-mail";"Nome";"Equipe";"Cargo";"Status";"Unidade";"Classificação operacional";"Data da métrica"\r\n' +
      '"ana@example.com";"Ana ""Silva""";"Equipe; Norte";"Assessora";"Ativo";"1";"Destaque";"2026-12-01"\r\n'
  );
});

test("gera apenas o cabeçalho quando não há colaboradores no mês", () => {
  const csv = gerarCsv([]);

  assert.equal(csv.split("\r\n").length, 2);
  assert.match(csv, /"E-mail";"Nome"/);
});
