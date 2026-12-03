// Simula somente o contrato HTTP do Twenty usado nestes testes.
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { json } from "node:stream/consumers";

export function fakeTwenty() {
  const patients = new Map();
  const unavailable = new Set();
  const server = createServer(async (req, res) => {
    function reply(status, body) {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    }
    const url = new URL(req.url, "http://localhost");
    if (req.headers.authorization !== "Bearer crm-local") return reply(401, {});
    if (url.pathname !== "/rest/clinicalPatients") return reply(404, {});
    if (req.method === "POST") {
      const row = { ...(await json(req)), id: randomUUID() };
      patients.set(row.id, row);
      return reply(201, { data: { createClinicalPatient: row } });
    }
    const match = /^and\(tenantRef\[eq\]:([\w-]+)(?:,id\[eq\]:([\w-]+))?\)$/.exec(
      url.searchParams.get("filter"),
    );
    if (req.method !== "GET" || !match) return reply(400, {});
    const [, orgId, id] = match;
    if (unavailable.has(id)) return reply(503, {});
    const rows = [...patients.values()].filter(
      (p) => p.tenantRef === orgId && (!id || p.id === id),
    );
    reply(200, { data: { clinicalPatients: rows } });
  });
  return { server, unavailable };
}
