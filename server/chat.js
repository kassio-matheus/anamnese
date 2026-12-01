import { query } from "./db.js";
import { patients } from "./crm.js";
import { answer, embed, hasAI } from "./ai.js";
import { httpError } from "./security.js";

const normalize = (value) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const wordsToIgnore = new Set(
  "qual quais que quando sobre quais quem quanto idade nome quais tem teve como onde mais para pelo pela dos das nos nas uma umas uns foi ser serao esse essa dele dela paciente pacientes consulta consultas faz fazer anos dias dados diga quero saber alguma algum voce pode quais todo todas todos conte resumo resuma historico".split(
    " ",
  ),
);
function terms(text) {
  return [...new Set(normalize(text).match(/[a-z0-9]{3,}/g) ?? [])]
    .filter((word) => !wordsToIgnore.has(word))
    .slice(0, 20);
}
function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0,
    normA = 0,
    normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] ** 2;
    normB += b[i] ** 2;
  }
  return normA && normB ? dot / Math.sqrt(normA * normB) : 0;
}
export async function ask(org, { question, patientId, history }) {
  let records = await patients(org.id, patientId);
  if (patientId && !records.length)
    throw httpError(404, "Paciente não encontrado.");
  const questionText = normalize(question);
  const explicit = records.filter((record) => {
    const name = normalize(record.name);
    const first = name.split(/\s+/)[0];
    const mentioned =
      first.length >= 3 &&
      new RegExp(
        "(^|[^a-z])" + first.replace(/[^a-z]/g, "") + "($|[^a-z])",
      ).test(questionText);
    return questionText.includes(name) || mentioned;
  });
  if (explicit.length) records = explicit;
  const ai = hasAI(org);
  const queryTerms = terms(question);
  const historyTerms =
    history.length && queryTerms.length < 3
      ? terms(history.at(-1).question)
      : [];
  const searchTerms = [...new Set([...queryTerms, ...historyTerms])].slice(
    0,
    20,
  );
  const searchText = searchTerms.join("|");
  const [vector, candidates] = await Promise.all([
    ai
      ? embed(org, [
          question + (historyTerms.length ? " " + historyTerms.join(" ") : ""),
        ])
          .then(([item]) => item)
          .catch(() => null)
      : null,
    query(
      `WITH base AS (
      SELECT s.source_id,s.kind,s.body,s.starts_at,s.embedding,v.id AS "visitId", v.patient_id AS "patientId",v.created_at AS date,
      CASE WHEN $3='' THEN 0 ELSE ts_rank(to_tsvector('portuguese',s.body),to_tsquery('portuguese',$3)) END AS lexical
      FROM geminios.sources s JOIN geminios.visits v ON v.id=s.visit_id
      WHERE v.org_id=$1 AND v.status='approved' AND v.patient_id=ANY($2::uuid[])
    ) SELECT * FROM base ORDER BY lexical DESC, date DESC LIMIT 4500`,
      [org.id, records.map((record) => record.id), searchText],
    ),
  ]);
  const byId = new Map(records.map((p) => [p.id, p]));
  const ranked = candidates.rows
    .map((item) => {
      const haystack = normalize(item.body);
      const exact = searchTerms.filter((word) =>
        haystack.includes(word),
      ).length;
      const lexical = Math.min(1, item.lexical * 2 + exact * 0.13);
      return {
        ...item,
        score: lexical + Math.max(0, cosine(item.embedding, vector)) * 0.75,
        patientName: byId.get(item.patientId).name,
      };
    })
    .sort((a, b) => b.score - a.score);
  const profiles = records
    .slice(0, patientId || explicit.length ? 15 : 20)
    .map((record) => ({
      patientId: record.id,
      patientName: record.name,
      kind: "Cadastro",
      date: record.createdAt,
      body: [
        record.name,
        record.birthDate && "Nascimento: " + record.birthDate,
        record.email && "E-mail: " + record.email,
        record.phone && "Telefone: " + record.phone,
        record.notes && "Observações: " + record.notes,
      ]
        .filter(Boolean)
        .join(" · "),
    }));
  const chosen = [...ranked.filter((item) => item.score > 0.07).slice(0, 18)];
  if (ai && !chosen.length && (patientId || explicit.length))
    chosen.push(...ranked.slice(0, 12));
  const selectedProfiles = ai
    ? profiles.slice(0, chosen.length ? 6 : 20)
    : profiles.filter(() =>
        /telefone|contato|email|cadastro|nascimento|idade|pacientes|observac/.test(
          questionText,
        ),
      );
  chosen.push(...selectedProfiles);
  const fallback =
    "Não encontrei informação suficiente nos cadastros e nas consultas aprovadas deste espaço.";
  if (!chosen.length)
    return { answer: fallback, sources: [], mode: ai ? "ai" : "local" };
  if (!ai) {
    const excerpts = chosen.slice(0, 3);
    return {
      answer:
        "Encontrei estes trechos no histórico: " +
        excerpts.map((item, i) => "[" + (i + 1) + "]").join(" "),
      sources: publicSources(excerpts),
      mode: "local",
    };
  }
  const result = await answer(org, question, history, chosen);
  const cited = [...new Set(result.sourceIds)]
    .filter((id) => id >= 1 && id <= chosen.length)
    .map((id) => chosen[id - 1]);
  return {
    answer: cited.length ? result.answer : fallback,
    sources: publicSources(cited),
    mode: "ai",
  };
}

function publicSources(records) {
  return records.map(
    ({
      patientId,
      patientName,
      visitId,
      date,
      kind,
      body,
      starts_at,
      source_id,
    }) => ({
      patientId,
      patientName,
      visitId,
      date,
      kind,
      excerpt: body.slice(0, 1100),
      start:
        starts_at === null || starts_at === undefined
          ? null
          : Number(starts_at),
      sourceId: source_id,
    }),
  );
}
