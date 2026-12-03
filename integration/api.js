import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import { fakeTwenty } from "./twenty.js";

const socket = process.env.ANAMNESE_TEST_SOCKET;
assert.match(
  socket ?? "",
  /^\/tmp\/anamnese-test\.[a-zA-Z0-9]{8}$/,
  "Use npm run test:integration",
);
const dbUrl = new URL("postgresql://postgres@localhost:5432/postgres");
dbUrl.searchParams.set("host", socket);
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL: dbUrl.href,
  APP_ENCRYPTION_KEY: randomBytes(32).toString("hex"),
  TWENTY_API_KEY: "crm-local",
  OPENAI_API_KEY: "",
  DEMO_OPENAI_API_KEY: "",
  DEMO_OPENAI_SOURCE_WORKSPACE: "",
  APP_PUBLIC_URL: "",
});

const crm = fakeTwenty();
let api, pool, base, owner, clinician, outsider, issueAccess;
before(async () => {
  crm.server.listen(0, "127.0.0.1");
  await once(crm.server, "listening");
  process.env.TWENTY_URL = "http://127.0.0.1:" + crm.server.address().port;
  const { db, initialize, addOrg } = await import("../server/db.js");
  ({ issueWorkspaceAccess: issueAccess } = await import("../server/security.js"));
  pool = db;
  await initialize();
  const { app } = await import("../server/index.js");
  api = app.listen(0, "127.0.0.1");
  await once(api, "listening");
  base = "http://127.0.0.1:" + api.address().port + "/api";
  const name = "Clínica de teste";
  const ownerId = await addAccount();
  const outsiderId = await addAccount();
  const clinicianId = await addAccount();
  const query = pool.query.bind(pool);
  const orgId = await addOrg(query, ownerId, {
    name,
    kind: "clinic",
  });
  const outsiderOrg = await addOrg(query, outsiderId, {
    name: "Outra clínica de teste",
    kind: "clinic",
  });
  await pool.query("INSERT INTO geminios.memberships VALUES($1,$2,'clinician')", [
    orgId,
    clinicianId,
  ]);
  owner = { ...(await openClinic(ownerId, orgId)), name };
  clinician = await openClinic(clinicianId, orgId);
  outsider = await openClinic(outsiderId, outsiderOrg);
});

after(async () => {
  for (const server of [api, crm.server]) {
    if (server?.listening)
      await new Promise((resolve) => server.close(resolve));
  }
  await pool?.end();
});

function request(path, { method = "GET", cookie, body } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (body !== undefined) headers["content-type"] = "application/json";
  return fetch(base + path, { method, headers, body: JSON.stringify(body) });
}

async function json(responsePromise, status = 200) {
  const response = await responsePromise;
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
}

async function addAccount() {
  const id = randomUUID();
  await pool.query("INSERT INTO geminios.accounts VALUES($1,$2,$3,$4)", [
    id,
    "Profissional de teste",
    id + "@example.org",
    "",
  ]);
  return id;
}

function openWorkspace(body, cookie) {
  return request("/workspace", { method: "POST", cookie, body });
}

async function openClinic(id, orgId, access = issueAccess(id + "@example.org", orgId)) {
  const response = await openWorkspace({ access });
  const workspace = await json(response);
  assert.equal(workspace.id, orgId);
  assert.equal(workspace.demo, false);
  const cookie = response.headers.get("set-cookie").split(";")[0];
  return { id, orgId, cookie };
}

function inOrg(user, path, method = "GET", body) {
  return request("/orgs/" + user.orgId + path, {
    method,
    body,
    cookie: user.cookie,
  });
}

async function newDraft() {
  const person = await json(
    inOrg(owner, "/patients", "POST", { name: "Paciente " + randomUUID() }),
    201,
  );
  const draft = await json(
    inOrg(owner, "/visits", "POST", {
      patientId: person.id,
      title: "Consulta de teste",
      mode: "demo",
      consent: "yes",
    }),
    201,
  );
  assert.equal(draft.status, "draft");
  return { ...draft, patientName: person.name };
}

function review(draft) {
  return {
    revision: draft.revision,
    note: draft.note,
    speakers: draft.speakers,
  };
}

function approve(draft) {
  return inOrg(
    owner,
    "/visits/" + draft.id + "/approve",
    "POST",
    review(draft),
  );
}

async function archives(id) {
  return (
    await pool.query(
      "SELECT data FROM geminios.visit_pdfs WHERE visit_id = $1",
      [id],
    )
  ).rows;
}

async function accesses(id) {
  const result = await pool.query(
    "SELECT user_id FROM geminios.visit_pdf_accesses WHERE visit_id = $1",
    [id],
  );
  return result.rows.map((row) => row.user_id);
}

test("o vínculo abre duas sessões independentes e cada link só pode ser usado uma vez", async () => {
  const { access } = await json(inOrg(owner, "/settings/access-link", "POST"));
  const secondBrowser = await openClinic(owner.id, owner.orgId, access);
  assert.notEqual(secondBrowser.cookie, owner.cookie);
  await json(openWorkspace({ access }), 403);
  await json(openWorkspace({ access: "link-invalido" }), 403);
  const resumed = await json(
    openWorkspace({ privateWorkspace: true }, secondBrowser.cookie),
  );
  assert.equal(resumed.id, owner.orgId);
  assert.equal((await json(inOrg(owner, "/settings"))).role, "owner");
});

test("apenas um cookie de sessão válido abre as configurações da clínica", async () => {
  const settings = "/orgs/" + owner.orgId + "/settings";
  await json(request(settings, { cookie: `tema=claro; ${owner.cookie}; idioma=pt` }));
  for (const cookie of [undefined, "outro_" + owner.cookie, owner.cookie + "a"])
    await json(request(settings, { cookie }), 401);
});

test("o clínico lê as configurações e apenas o administrador pode editá-las", async () => {
  assert.equal((await json(inOrg(clinician, "/settings"))).role, "clinician");
  await json(
    inOrg(clinician, "/settings", "PATCH", { name: "Outro nome" }),
    403,
  );
  await json(request("/orgs/" + owner.orgId + "/settings", {
    cookie: outsider.cookie,
  }), 404);
});

test("criar consulta exige consentimento e os modos de áudio exigem um arquivo", async () => {
  const person = await json(
    inOrg(owner, "/patients", "POST", { name: "Pessoa fictícia" }),
    201,
  );
  const input = { patientId: person.id, title: "Teste", mode: "demo" };
  const error = await json(inOrg(owner, "/visits", "POST", input), 422);
  assert.ok(error.fields.includes("consent"));
  await json(
    inOrg(owner, "/visits", "POST", {
      ...input,
      mode: "economy",
      consent: "yes",
    }),
    422,
  );
  const history = await json(inOrg(owner, "/patients/" + person.id));
  assert.deepEqual(history.visits.items, []);
  await json(inOrg(outsider, "/patients/" + person.id), 404);
});

test("revisão rejeita evidências inexistentes e impede sobrescrever uma edição mais recente", async () => {
  const draft = await newDraft();
  const path = "/visits/" + draft.id;
  const invalid = structuredClone(review(draft));
  invalid.note.complaint.evidence = [99999];
  await json(inOrg(owner, path + "/review", "PATCH", invalid), 422);
  const edited = structuredClone(review(draft));
  edited.note.complaint.text = "Texto revisado de teste";
  const saved = await json(inOrg(owner, path + "/review", "PATCH", edited));
  assert.equal(saved.revision, draft.revision + 1);
  await json(approve(draft), 409);
  const actual = await json(inOrg(owner, path));
  assert.equal(actual.note.complaint.text, edited.note.complaint.text);
  assert.equal(actual.status, "draft");
  assert.deepEqual(await archives(draft.id), []);
});

test("o clínico visualiza e baixa os bytes arquivados, mesmo com o cadastro do CRM indisponível", async () => {
  const draft = await newDraft();
  const approved = await json(approve(draft));
  assert.equal(approved.status, "approved");
  const files = await archives(draft.id);
  assert.equal(files.length, 1);
  const data = files[0].data;
  const extracted = spawnSync("pdftotext", ["-enc", "UTF-8", "-", "-"], {
    input: data,
    encoding: "utf8",
  });
  assert.equal(extracted.status, 0, extracted.stderr);
  const text = extracted.stdout.replace(/\s+/g, " ");
  for (const expected of [
    draft.patientName,
    owner.name.toUpperCase(),
    draft.note.complaint.text,
    "CASO FICTÍCIO",
  ]) {
    assert.ok(text.includes(expected), "Texto ausente no PDF: " + expected);
  }
  assert.deepEqual(await accesses(draft.id), []);
  crm.unavailable.add(draft.patientId);
  for (const [suffix, disposition] of [
    ["?view=inline", "inline"],
    ["", "attachment"],
  ]) {
    const res = await inOrg(clinician, "/visits/" + draft.id + "/pdf" + suffix);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/pdf");
    assert.equal(
      res.headers.get("content-disposition"),
      `${disposition}; filename="anamnese-${draft.id}.pdf"`,
    );
    assert.equal(res.headers.get("content-length"), String(data.length));
    assert.match(res.headers.get("cache-control"), /\bprivate\b/);
    assert.match(res.headers.get("cache-control"), /\bno-store\b/);
    assert.deepEqual(Buffer.from(await res.arrayBuffer()), data);
  }
  assert.deepEqual(await accesses(draft.id), [clinician.id, clinician.id]);
});

test("rascunhos, sessões ausentes e outras clínicas não recebem o PDF nem geram acesso", async () => {
  const draft = await newDraft();
  const pdf = "/visits/" + draft.id + "/pdf";
  for (const suffix of ["", "?view=inline"])
    await json(inOrg(owner, pdf + suffix), 409);
  await json(approve(draft));
  for (const suffix of ["", "?view=inline"]) {
    const path = "/orgs/" + owner.orgId + pdf + suffix;
    await json(request(path), 401);
    await json(request(path, { cookie: outsider.cookie }), 404);
    await json(inOrg(outsider, pdf + suffix), 404);
  }
  assert.deepEqual(await accesses(draft.id), []);
});

test("falha ao preparar o arquivo desfaz a aprovação e permite tentar novamente", async () => {
  const draft = await newDraft();
  // Consultas antigas sem nome local ainda dependem do CRM para arquivar o PDF.
  await pool.query("UPDATE geminios.visits SET patient_name=NULL WHERE id=$1", [
    draft.id,
  ]);
  crm.unavailable.add(draft.patientId);
  await json(approve(draft), 502);
  const current = await json(inOrg(owner, "/visits/" + draft.id));
  assert.equal(current.status, "draft");
  assert.equal(current.approvedAt, null);
  assert.equal(current.revision, draft.revision);
  assert.deepEqual(await archives(draft.id), []);
  const sources = await pool.query(
    "SELECT 1 FROM geminios.sources WHERE visit_id = $1",
    [draft.id],
  );
  assert.equal(sources.rowCount, 0);
  crm.unavailable.delete(draft.patientId);
  assert.equal((await json(approve(draft))).status, "approved");
  assert.equal((await archives(draft.id)).length, 1);
});

test("dois primeiros acessos a uma consulta antiga geram um único arquivo e dois registros de leitura", async () => {
  const draft = await newDraft();
  await json(approve(draft));
  // Reproduz o estado anterior à integração: aprovação existente sem PDF arquivado.
  await pool.query("DELETE FROM geminios.visit_pdfs WHERE visit_id = $1", [
    draft.id,
  ]);
  const path = "/visits/" + draft.id + "/pdf";
  const responses = await Promise.all([
    inOrg(owner, path),
    inOrg(owner, path + "?view=inline"),
  ]);
  const files = await archives(draft.id);
  assert.equal(files.length, 1);
  for (const response of responses) {
    assert.equal(response.status, 200);
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), files[0].data);
  }
  assert.equal((await accesses(draft.id)).length, 2);
});

test("a busca local e o histórico do paciente refletem a aprovação da consulta", async () => {
  const draft = await newDraft();
  const search = () =>
    json(
      inOrg(owner, "/chat", "POST", {
        patientId: draft.patientId,
        question: "dipirona",
      }),
    );
  const draftSources = (await search()).sources.filter((source) => source.visitId);
  assert.ok(draftSources.length > 0);
  assert.ok(draftSources.every((source) => source.kind.startsWith("Não aprovada")));
  await json(approve(draft));
  const result = await search();
  assert.equal(result.mode, "local");
  const approvedSources = result.sources.filter((source) => source.visitId);
  assert.ok(
    approvedSources.some((source) =>
      source.excerpt.toLowerCase().includes("dipirona"),
    ),
  );
  assert.ok(
    approvedSources.every(
      (source) =>
        source.visitId === draft.id &&
        source.patientId === draft.patientId &&
        !source.kind.startsWith("Não aprovada"),
    ),
  );
  const history = await json(inOrg(owner, "/patients/" + draft.patientId));
  assert.deepEqual(
    history.visits.items.map((v) => [v.id, v.status]),
    [[draft.id, "approved"]],
  );
});
