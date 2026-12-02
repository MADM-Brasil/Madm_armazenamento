import assert from "node:assert/strict";
import test from "node:test";
import { validarPeriodoArmazenavel } from "../bd/db.js";
import { CONSULTAS } from "../router/metricas_comercial.js";

test("permite armazenar somente o mês atual e os 11 anteriores", () => {
  const hoje = new Date(2026, 11, 2);

  assert.doesNotThrow(() => validarPeriodoArmazenavel("2026-01", hoje));
  assert.doesNotThrow(() => validarPeriodoArmazenavel("2026-12", hoje));
  assert.throws(() => validarPeriodoArmazenavel("2025-12", hoje), /entre 2026-01 e 2026-12/);
  assert.throws(() => validarPeriodoArmazenavel("2027-01", hoje), /entre 2026-01 e 2026-12/);
});

test("limita consultas temporais do armazém aos últimos 12 meses", () => {
  const consultasTemporais = [
    "colaboradores_view",
    "deals",
    "historico_movimentacoes",
    "assinaturas",
    "processos",
    "view_emitidos",
    "view_assinados",
    "juridico_auditoria",
    "ligacoes_olos",
    "legado_emitidos_assinados",
    "legado_kommo_leads",
  ];

  for (const nome of consultasTemporais) {
    const sql = CONSULTAS[nome];
    assert.ok(
      sql.includes("DATE_TRUNC('month', CURRENT_DATE) - INTERVAL '11 months'"),
      `${nome} precisa limitar o início da janela`
    );
    assert.ok(
      sql.includes("DATE_TRUNC('month', CURRENT_DATE) + INTERVAL '1 month'"),
      `${nome} precisa limitar o fim da janela`
    );
  }

  assert.ok(CONSULTAS.colaboradores_view.includes("LEFT(TRIM(periodo::text), 7)"));
  assert.ok(CONSULTAS.colaboradores_view.includes("TO_CHAR(DATE_TRUNC('month', CURRENT_DATE)"));
});
