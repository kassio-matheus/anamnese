import test from "node:test";
import assert from "node:assert/strict";
import { patientPatch } from "../server/inputs.js";
import { runTool } from "../server/assistant-tools.js";
import { patientAge } from "../web/patient-age.js";

test("patient edits preserve omitted contact, profile and custom fields", () => {
  assert.deepEqual(patientPatch({ details: { occupation: "Docente" } }), {
    details: { occupation: "Docente" },
  });
  assert.deepEqual(patientPatch({ phone: "" }), { phone: "" });
});
test("age changes on the birthday and handles missing and future dates", () => {
  assert.equal(patientAge("2000-12-02", new Date(2026, 11, 1)), "25 anos");
  assert.equal(patientAge("2000-12-02", new Date(2026, 11, 2)), "26 anos");
  assert.equal(patientAge("", new Date()), "—");
  assert.equal(patientAge("2050-02-02", new Date(2026, 11, 1)), "—");
});
test("a patient chat cannot target another patient or prepare privileged edits as a clinician", async () => {
  const context = {
    org: { role: "clinician" },
    user: {},
    scoped: "88262345-8373-4112-b2c9-e03fee63c902",
  };
  await assert.rejects(
    runTool(
      "cadastro",
      { patientId: "88262345-8373-4112-b2c9-e03fee63c903" },
      context,
    ),
    { status: 403 },
  );
  await assert.rejects(
    runTool(
      "preparar_campo",
      { label: "Idioma", prompt: "Idioma preferido" },
      context,
    ),
    { status: 403 },
  );
  await assert.rejects(
    runTool("preparar_organizacao", { name: "Outro" }, context),
    { status: 403 },
  );
});

test("CRM pages use the provider cursor and creation-date ordering", async (t) => {
  const { patientPage } = await import("../server/crm.js");
  const oldUrl = process.env.TWENTY_URL,
    oldKey = process.env.TWENTY_API_KEY;
  process.env.TWENTY_URL = "https://fixture.invalid";
  process.env.TWENTY_API_KEY = "fixture";
  t.after(() => {
    for (const [key, old] of [
      ["TWENTY_URL", oldUrl],
      ["TWENTY_API_KEY", oldKey],
    ]) {
      if (old === undefined) delete process.env[key];
      else process.env[key] = old;
    }
  });
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url.searchParams.get("starting_after"), "next-page");
    assert.match(
      url.searchParams.get("order_by"),
      /^createdAt\[DescNullsLast\]/,
    );
    assert.match(url.searchParams.get("filter"), /tenantRef\[eq\]:test-space/);
    return Response.json({
      data: { clinicalPatients: [] },
      pageInfo: { hasNextPage: false },
    });
  });
  assert.deepEqual(
    (await patientPage("test-space", { cursor: "next-page", recent: true }))
      .items,
    [],
  );
});
