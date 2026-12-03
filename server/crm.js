import { httpError } from "./security.js";

const object = "clinicalPatients";
export async function twenty(
  path,
  {
    method = "GET",
    body,
    key = process.env.TWENTY_API_KEY,
    base = process.env.TWENTY_URL,
  } = {},
) {
  if (!base || !key) throw httpError(503, "O CRM ainda está em configuração.");
  let response;
  try {
    response = await fetch(new URL(path, base), {
      method,
      headers: {
        Authorization: "Bearer " + key,
        "Content-Type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    throw httpError(
      503,
      "O serviço de cadastro está indisponível. Tente novamente.",
    );
  }
  const result = await response.json().catch(() => null);
  if (!response.ok || !result || result.errors?.length) {
    if (response.status === 404)
      throw httpError(404, "Registro não encontrado.");
    const error = httpError(
      502,
      "O serviço de cadastro não conseguiu concluir a operação.",
    );
    error.details =
      result?.errors ?? result?.messages ?? result?.message ?? response.status;
    throw error;
  }
  return result;
}

function shape(row) {
  const {
    id,
    name,
    birthDate,
    contactEmail,
    contactPhone,
    profileNotes,
    createdAt,
  } = row;
  return {
    id,
    name,
    birthDate: birthDate?.slice(0, 10) ?? "",
    email: contactEmail ?? "",
    phone: contactPhone ?? "",
    notes: profileNotes ?? "",
    createdAt,
  };
}

function nameForSearch(value) {
  return value
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const phoneDigits = (value) => value.replace(/\D/g, "");

function phoneForSearch(value) {
  const digits = phoneDigits(value);
  const brazilian = /^(?:00)?55(\d{10,11})$/.exec(digits);
  if (!brazilian && /^(\+|00)/.test(value.trim())) return digits;

  const national = brazilian?.[1] ?? digits;
  const match = /^(?:([1-9]\d))?(9\d{8}|[2-9]\d{7})$/.exec(national);
  if (!match) return digits;

  const [, area, local] = match;
  const prefix = area ? "55" + area : "";
  const numbers = new Set([digits, prefix + local]);
  if (/^9[6-9]\d{7}$/.test(local)) numbers.add(prefix + local.slice(1));
  if (/^[6-9]\d{7}$/.test(local)) numbers.add(prefix + "9" + local);
  return [...numbers].join(" ");
}

export function patientSearchFields({ name, phone }) {
  return {
    nameSearch: name === undefined ? undefined : nameForSearch(name),
    phoneSearch: phone === undefined ? undefined : phoneForSearch(phone),
  };
}

function searchFilter(q) {
  const term = q.replace(/[^\p{L}\p{N}@.+ -]/gu, " ").trim();
  const like = (field, value) =>
    field + "[ilike]:" + JSON.stringify("%" + value + "%");
  const conditions = term
    ? ["name", "contactEmail", "contactPhone"].map((field) => like(field, term))
    : [];
  const name = nameForSearch(q);
  if (name) {
    const words = name.split(" ");
    const clauses = words.map((word) => like("nameSearch", word));
    conditions.push(
      clauses.length === 1 ? clauses[0] : "and(" + clauses.join(",") + ")",
    );
  }
  if (/^[\d+().\s/-]+$/.test(q)) {
    const digits = phoneDigits(q).replace(/^0055(?=\d)/, "55");
    if (digits) conditions.push(like("phoneSearch", digits));
  }
  return conditions.length ? "or(" + conditions.join(",") + ")" : null;
}

export async function patientPage(
  orgId,
  { id, ids, q, cursor, recent, limit = 20 } = {},
) {
  const filters = ["tenantRef[eq]:" + orgId];
  if (id) filters.push("id[eq]:" + id);
  if (ids?.length) filters.push("id[in]:[" + ids.join(",") + "]");
  const search = q && searchFilter(q);
  if (search) filters.push(search);
  const params = new URLSearchParams({
    filter: "and(" + filters.join(",") + ")",
    limit: String(limit),
  });
  if (recent)
    params.set("order_by", "createdAt[DescNullsLast],id[DescNullsLast]");
  if (cursor) params.set("starting_after", cursor);
  const { data, pageInfo, totalCount } = await twenty(
    "/rest/" + object + "?" + params,
  );
  const records = data?.[object];
  if (
    !Array.isArray(records) ||
    records.some(
      (row) =>
        row.tenantRef !== orgId ||
        (id && row.id !== id) ||
        (ids && !ids.includes(row.id)),
    )
  ) {
    throw httpError(
      502,
      "O serviço de cadastro retornou um conjunto inesperado.",
    );
  }
  return {
    items: records.map(shape),
    total: totalCount,
    next: pageInfo?.hasNextPage ? pageInfo.endCursor : null,
  };
}
export async function patient(orgId, id) {
  const {
    items: [record],
  } = await patientPage(orgId, { id, limit: 1 });
  if (!record) throw httpError(404, "Paciente não encontrado.");
  return record;
}

export async function writePatient(orgId, values, id) {
  if (id) await patient(orgId, id);
  const { data } = await twenty("/rest/" + object + (id ? "/" + id : ""), {
    method: id ? "PATCH" : "POST",
    body: {
      name: values.name,
      tenantRef: orgId,
      birthDate:
        values.birthDate === undefined ? undefined : values.birthDate || null,
      contactEmail: values.email,
      contactPhone: values.phone,
      profileNotes: values.notes,
      ...patientSearchFields(values),
    },
  });
  const row = Object.values(data ?? {})[0];
  if (row?.tenantRef !== orgId)
    throw httpError(502, "O serviço de cadastro não confirmou a operação.");
  return shape(row);
}
