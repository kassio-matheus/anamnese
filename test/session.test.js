import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { issueWorkspaceAccess, unseal } from "../server/security.js";

test("links de acesso identificam a clínica e expiram em 30 minutos", () => {
  process.env.APP_ENCRYPTION_KEY = randomBytes(32).toString("hex");
  const orgId = randomUUID();
  const email = "  PROFISSIONAL@example.org ";
  const before = Date.now();
  const first = JSON.parse(unseal(issueWorkspaceAccess(email, orgId)));
  const second = JSON.parse(unseal(issueWorkspaceAccess(email, orgId)));
  const lifetime = 30 * 60 * 1000;
  assert.equal(first.use, "geminesis-browser-access");
  assert.equal(first.email, "profissional@example.org");
  assert.equal(first.orgId, orgId);
  assert.ok(first.expires >= before + lifetime);
  assert.ok(first.expires <= Date.now() + lifetime);
  assert.notEqual(first.id, second.id);
});
