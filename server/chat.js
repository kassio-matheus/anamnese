import {
  sections,
  intakeQuestions,
  transcriptSources,
  clinicalSegments,
} from "./clinical.js";
import { httpError } from "./security.js";
import { query } from "./db.js";
import { patientPage } from "./crm.js";
import { profileLabels } from "./patient-details.js";
import { visit } from "./visits.js";
import { embed } from "./ai.js";

const normalize = (text) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const stop = new Set(
  "qual quais que quando sobre quem quanto onde mais para pelo pela dos das nos nas uma umas uns foi ser esse essa dele dela paciente pacientes consulta consultas faz fazer anos dias dados diga quero saber alguma algum voce pode todas todos conte resumo resuma historico como meu minha esta este ultima qual em com tem".split(
    " ",
  ),
);
const words = (text) =>
  [...new Set(normalize(text).match(/[a-z0-9]{3,}/g) ?? [])]
    .filter((word) => !stop.has(word))
    .slice(0, 20);
export const guidance = [
  {
    kind: "Ajuda",
    target: "/consultas/nova",
    body: "Nova consulta: selecione um paciente, confirme a autorização, grave ou envie áudio e revise o questionário.",
  },
  {
    kind: "Ajuda",
    target: "/pacientes",
    body: "Pacientes: use o microfone ao lado do nome para iniciar uma consulta. Abra o cadastro para ver idade, contatos e histórico. Campos personalizados podem ser definidos nas configurações.",
  },
  {
    kind: "Ajuda",
    target: "/configuracoes",
    body: "Configurações: administradores podem definir dados da organização, adicionar campos personalizados, configurar e testar a OpenAI.",
  },
  {
    kind: "Ajuda",
    target: "/consultas",
    body: "Consultas: pesquise pelo título, filtre por paciente e status e revise ou aprove a anamnese. Após aprovar, use Visualizar PDF ou Baixar PDF na consulta ou no histórico. A aba Questionário mostra respostas e trechos de origem. Excluir consulta pede confirmação e apaga áudio, transcrição, anamnese e PDF.",
  },
];
function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  let dot = 0,
    aa = 0,
    bb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    aa += a[i] ** 2;
    bb += b[i] ** 2;
  }
  return aa && bb ? dot / Math.sqrt(aa * bb) : 0;
}

export async function findNamed(orgId, question) {
  const raw = question.match(/[\p{L}]{3,}/gu) ?? [];
  const tokens = [
    ...new Set(raw.filter((word) => !stop.has(normalize(word)))),
  ].slice(0, 6);
  const pages = await Promise.all(
    tokens.map((q) => patientPage(orgId, { q, limit: 12 })),
  );
  const text = " " + normalize(question).replace(/[^a-z0-9]+/g, " ") + " ";
  const matches = new Map(
    pages
      .flatMap(({ items }) => items)
      .filter(({ name }) => {
        const first = normalize(name).split(/\s+/)[0];
        return text.includes(" " + first + " ");
      })
      .map((record) => [record.id, record]),
  );
  const full = [...matches.values()].filter((p) =>
    text.includes(" " + normalize(p.name) + " "),
  );
  return full.length ? full : [...matches.values()];
}

export async function clinicalSources(org, scoped, question, semantic = false) {
  const terms = words(question);
  const chosen = [];
  const search = terms.join("|");
  const base = `SELECT s.source_id,s.kind,s.body,s.starts_at,s.embedding,v.id AS "visitId",v.patient_id AS "patientId",
      v.patient_name AS "patientName",v.created_at AS date
      FROM geminios.sources s JOIN geminios.visits v ON v.id=s.visit_id
      WHERE v.org_id=$1 AND v.status='approved' AND ($2::uuid IS NULL OR v.patient_id=$2)`;
  const [lexical, recent, vector] = await Promise.all([
    search
      ? query(
          base +
            ` AND to_tsvector('portuguese',s.body) @@ to_tsquery('portuguese',$3)
        ORDER BY ts_rank(to_tsvector('portuguese',s.body),to_tsquery('portuguese',$3)) DESC,v.created_at DESC LIMIT 100`,
          [org.id, scoped ?? null, search],
        )
      : { rows: [] },
    scoped
      ? query(base + " ORDER BY v.created_at DESC,s.source_id LIMIT 160", [
          org.id,
          scoped,
        ])
      : { rows: [] },
    semantic && scoped
      ? embed(org, [question])
          .then(([value]) => value)
          .catch(() => null)
      : null,
  ]);
  const candidates = [
    ...new Map(
      [...lexical.rows, ...recent.rows].map((r) => [
        r.visitId + "/" + r.source_id,
        r,
      ]),
    ).values(),
  ];
  const ranked = candidates
    .map((r) => {
      const segmentId = /^segment-(\d+)$/.exec(r.source_id)?.[1];
      const body = normalize(r.body);
      return {
        ...r,
        segmentId: segmentId == null ? undefined : Number(segmentId),
        score:
          terms.filter((term) => body.includes(term)).length * 0.2 +
          Math.max(0, cosine(r.embedding, vector)),
      };
    })
    .sort((a, b) => b.score - a.score);
  chosen.push(
    ...ranked.filter((r) => r.score > 0 || (semantic && scoped)).slice(0, 20),
  );
  const unknown = [
    ...new Set(
      chosen
        .filter((r) => r.patientId && !r.patientName)
        .map((r) => r.patientId),
    ),
  ];
  if (unknown.length) {
    const { items } = await patientPage(org.id, {
      ids: unknown,
      limit: unknown.length,
    });
    const names = new Map(items.map((p) => [p.id, p.name]));
    for (const item of chosen) item.patientName ||= names.get(item.patientId);
  }
  return chosen;
}

const audioWords = new Set(
  "recorte recortar audio arquivo trecho aquela essa este falou fala ouca ouvir escutar gravacao consulta quero mande reproduza exata somente apenas inteiro disponivel demonstrativa menciona relata sobre exatamente relato mencionou".split(
    " ",
  ),
);
export function audioExcerpt(record, request) {
  const raw = normalize(request);
  const times = [...raw.matchAll(/\b(\d{1,3}):(\d{2})(?::(\d{2}))?\b/g)];
  if (times.length === 2) {
    const seconds = ([, first, second, third]) =>
      third
        ? Number(first) * 3600 + Number(second) * 60 + Number(third)
        : Number(first) * 60 + Number(second);
    return { inicio: seconds(times[0]), fim: seconds(times[1]) };
  }
  const terms = words(request).filter((word) => !audioWords.has(word));
  const ranked = clinicalSegments(
    record.transcript ?? [],
    record.excludedSegments,
  )
    .flatMap((part) => {
      if (!Number.isFinite(part.start) || !Number.isFinite(part.end)) return [];
      const tokens = new Set(words(part.text));
      const score = terms.filter((term) => tokens.has(term)).length;
      return score ? [{ id: part.id, score }] : [];
    })
    .sort((a, b) => b.score - a.score);
  if (ranked[0] && (!ranked[1] || ranked[0].score > ranked[1].score))
    return { trecho: ranked[0].id };
  return null;
}

export async function visitSources(orgId, id, scoped, offset = 0, term = "") {
  const row = await visit(orgId, id);
  if (scoped && row.patientId !== scoped)
    throw httpError(404, "Consulta não encontrada para este paciente.");
  const transcript = row.transcript ?? [];
  const note = row.note || {};
  const base = {
    visitId: id,
    patientId: row.patientId,
    patientName: row.patientName,
    date: row.createdAt,
  };
  const label = row.status === "approved" ? "Aprovada" : "Não aprovada";
  const sources = [
    {
      kind: "Consulta",
      body: row.title + " · " + label + " · " + row.status,
      ...base,
    },
    ...sections
      .filter(([id]) => note[id]?.text)
      .map(([id, title]) => ({
        ...base,
        kind: label + " · Anamnese",
        body: title + " — " + note[id].text,
        segmentId: note[id].evidence?.[0],
        starts_at: transcript.find((s) => s.id === note[id].evidence?.[0])
          ?.start,
      })),
    ...(row.intake ?? [])
      .filter((entry) => entry.text)
      .map((entry) => ({
        ...base,
        kind: label + " · Questionário",
        body:
          (intakeQuestions.find(([id]) => id === entry.id)?.[2] || entry.id) +
          " — " +
          entry.text,
        segmentId: entry.evidence?.[0],
        starts_at: transcript.find((s) => s.id === entry.evidence?.[0])?.start,
      })),
    ...transcriptSources(
      clinicalSegments(transcript, row.excludedSegments),
      row.speakers,
      row.speakerOverrides,
    ).map((source) => ({
      ...base,
      kind: label + " · Transcrição",
      starts_at: source.start,
      ends_at: source.end,
      segmentId: source.segmentId,
      body: source.body,
    })),
  ];
  return sourcePage(sources, offset, term);
}

// Long plain-text transcripts and custom profiles can exceed a model excerpt.
export function sourcePage(sources, offset = 0, term = "") {
  const segments = sources.flatMap((source) => {
    if (source.body.length <= 2400) return [source];
    const chunks = [];
    for (let i = 0; i < source.body.length; i += 2200)
      chunks.push({ ...source, body: source.body.slice(i, i + 2400) });
    return chunks;
  });
  const terms = words(term);
  const filtered = terms.length
    ? segments.filter((s) => terms.some((w) => normalize(s.body).includes(w)))
    : segments;
  return {
    items: filtered.slice(offset, offset + 18),
    next: offset + 18 < filtered.length ? offset + 18 : null,
  };
}

export function patientSource(p) {
  const details = Object.entries(profileLabels).flatMap(([key, label]) =>
    p.details?.[key] ? [label + ": " + p.details[key]] : [],
  );
  const custom = (p.fields ?? []).flatMap((f) =>
    p.custom[f.id] ? [f.label + ": " + p.custom[f.id]] : [],
  );
  return {
    kind: "Cadastro",
    patientId: p.id,
    patientName: p.name,
    date: p.createdAt,
    body: [
      p.name,
      p.birthDate && "Nascimento: " + p.birthDate,
      p.email,
      p.phone,
      p.notes,
      ...details,
      ...custom,
    ]
      .filter(Boolean)
      .join(" · "),
  };
}
