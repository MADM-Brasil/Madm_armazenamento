import assert from "node:assert/strict";
import test from "node:test";
import { validateReadOnlyQuery, validateSessionStatement } from "../router/metricsApi.js";

test("accepts read-only SELECT and WITH queries", () => {
  assert.equal(validateReadOnlyQuery("SELECT * FROM core.colaboradores WHERE email = $1"), true);
  assert.equal(validateReadOnlyQuery("WITH dados AS (SELECT 1) SELECT * FROM dados"), true);
});

test("rejects invalid and multi-statement queries", () => {
  assert.equal(validateReadOnlyQuery("UPDATE core.colaboradores SET nome = 'x'"), false);
  assert.equal(validateReadOnlyQuery("SELECT 1; DELETE FROM core.colaboradores"), false);
  assert.equal(validateReadOnlyQuery(""), false);
});

test("allows only read-only analytics session commands", () => {
  assert.equal(validateSessionStatement("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY"), true);
  assert.equal(validateSessionStatement("SET LOCAL statement_timeout = '90000ms'"), true);
  assert.equal(validateSessionStatement("SELECT * FROM core.deals WHERE deal_id = $1"), true);
  assert.equal(validateSessionStatement("UPDATE core.deals SET is_deleted = true"), false);
  assert.equal(validateSessionStatement("SET ROLE postgres"), false);
});
