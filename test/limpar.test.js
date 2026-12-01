import assert from "node:assert/strict";
import test from "node:test";
import { ehRelatorioGerado } from "../router/limpar.js";

test("reconhece somente relatórios mensais de colaboradores", () => {
  assert.equal(ehRelatorioGerado("relatorio_colaboradores_2026-12.csv"), true);
  assert.equal(ehRelatorioGerado("relatorio_colaboradores_2026-13.csv"), false);
  assert.equal(ehRelatorioGerado("outro_arquivo.csv"), false);
});
