import test from "node:test";
import assert from "node:assert/strict";
import { patientPage, patientSearchFields, writePatient } from "../server/crm.js";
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

test("CRM patient search preserves tenant filtering, cursor and creation-date ordering", async (t) => {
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
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    requests.push({ url, ...options });
    if (options.method === "POST")
      return Response.json({
        data: { createClinicalPatient: { tenantRef: "test-space" } },
      });
    return Response.json({
      data: { clinicalPatients: [] },
      pageInfo: { hasNextPage: false },
    });
  });
  const page = await patientPage("test-space", {
    q: "Joao Avila",
    cursor: "next-page",
    recent: true,
  });
  assert.deepEqual(page.items, []);
  const nameQuery = requests[0].url.searchParams;
  assert.equal(nameQuery.get("starting_after"), "next-page");
  assert.match(nameQuery.get("order_by"), /^createdAt\[DescNullsLast\]/);
  assert.match(nameQuery.get("filter"), /tenantRef\[eq\]:test-space/);
  assert.match(
    nameQuery.get("filter"),
    /nameSearch\[ilike\]:"%joao%".*nameSearch\[ilike\]:"%avila%"/,
  );

  for (const [q, digits] of [
    ["75997136619", "75997136619"],
    ["(75) 99713-6619", "75997136619"],
    ["6619", "6619"],
  ]) {
    await patientPage("test-space", { q });
    const params = requests.at(-1).url.searchParams;
    assert(params.get("filter").includes(`phoneSearch[ilike]:"%${digits}%"`));
  }

  await writePatient("test-space", {
    name: "João D’Ávila",
    phone: "(75) 99713-6619",
  });
  const body = JSON.parse(requests.at(-1).body);
  assert.equal(body.contactPhone, "(75) 99713-6619");
  assert.equal(body.nameSearch, "joao d avila");
  assert(body.phoneSearch.includes("75997136619"));
});

test("patient search normalizes names and Brazilian telephone variants", () => {
  assert.deepEqual(
    patientSearchFields({
      name: "  João D’Ávila ",
      phone: "+55 (82) 98765-4321",
    }),
    {
      nameSearch: "joao d avila",
      phoneSearch: "5582987654321 558287654321",
    },
  );
  assert.equal(
    patientSearchFields({ phone: "(82) 8765-4321" }).phoneSearch,
    "8287654321 558287654321 5582987654321",
  );
  assert.equal(
    patientSearchFields({ phone: "+1 (213) 555-0123" }).phoneSearch,
    "12135550123",
  );
  assert.deepEqual(patientSearchFields({ phone: "" }), {
    nameSearch: undefined,
    phoneSearch: "",
  });
});
