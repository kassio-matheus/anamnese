import { query } from "./db.js";
import { patientPage } from "./crm.js";
import { detailedPatient, profileLabels } from "./patient-details.js";
import { listVisits } from "./visits.js";
import { answer, embed, hasAI } from "./ai.js";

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
const guidance = [
  {
    kind: "Ajuda",
    target: "/consultas/nova",
    body: "Nova consulta: selecione um paciente, confirme a autorização, grave ou envie áudio e revise o questionário. Após a aprovação, exporte o PDF na consulta.",
  },
  {
    kind: "Ajuda",
    target: "/pacientes",
    body: "Pacientes: busque e cadastre pacientes, abra o histórico e edite informações. Campos personalizados podem ser definidos nas configurações.",
  },
  {
    kind: "Ajuda",
    target: "/configuracoes",
    body: "Configurações: administradores podem definir dados da organização, adicionar campos personalizados, configurar e testar a OpenAI e convidar colegas. A seção Segurança permite alterar a própria senha.",
  },
  {
    kind: "Ajuda",
    target: "/consultas",
    body: "Consultas: pesquise pelo título, filtre por paciente e status e revise ou aprove a anamnese. A aba de questionário mostra as respostas extraídas e os trechos de origem.",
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

async function findNamed(orgId, question) {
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

export async function ask(org, { question, patientId, history }) {
  const previous = history.at(-1)?.question ?? "";
  const q = normalize(question);
  const isHelp =
    /^(como (eu |posso )?(usar|faco|criar|cadastrar|gravar|exportar|convidar|configurar|alterar|trocar|aprovar)|onde (fica|posso|altero|configuro)|o que (voce|o assistente) (faz|pode))/.test(
      q,
    );
  const isOverview =
    /quant[oa]s?\s+(pacientes|consultas)|consultas\s+(?:(?:estao|foram)\s+)?(recentes|pendentes|aprovadas|em revisao)|dados (da organizacao|do espaco)/.test(
      q,
    );
  let profiles = patientId ? [await detailedPatient(org.id, patientId)] : [];
  if (!patientId && !isHelp && !isOverview) {
    const found = await findNamed(org.id, question);
    const relevant = found.length
      ? found
      : previous
        ? await findNamed(org.id, previous)
        : [];
    if (relevant.length > 1) {
      return {
        answer:
          "Encontrei mais de um paciente com esse nome. Selecione o paciente para continuar.",
        mode: "local",
        sources: relevant.slice(0, 8).map((p, i) => ({
          citation: i + 1,
          patientId: p.id,
          patientName: p.name,
          kind: "Cadastro",
          excerpt: p.name,
        })),
      };
    }
    if (relevant.length)
      profiles = [await detailedPatient(org.id, relevant[0].id)];
  }
  const scoped = profiles[0]?.id;
  const ai = hasAI(org);
  const terms = [
    ...new Set([...words(question), ...words(previous).slice(0, 5)]),
  ].slice(0, 20);
  const chosen = [];
  if (isHelp) chosen.push(...guidance);
  if (isOverview) {
    const status = /em revisao/.test(q)
      ? "draft"
      : /consultas (?:foram |estao )?aprovadas/.test(q)
        ? "approved"
        : undefined;
    const [
      page,
      visits,
      {
        rows: [counts],
      },
    ] = await Promise.all([
      patientPage(org.id, { limit: 1 }),
      listVisits(org.id, { limit: 8, patientId: scoped, status }),
      query(
        `SELECT count(*)::int total,count(*) FILTER(WHERE status='draft')::int drafts,
        count(*) FILTER(WHERE status='approved')::int approved FROM geminios.visits WHERE org_id=$1 AND ($2::uuid IS NULL OR patient_id=$2)`,
        [org.id, scoped ?? null],
      ),
    ]);
    const details = Object.entries({
      legalName: "Razão social",
      specialty: "Especialidade",
      taxId: "Registro",
      phone: "Telefone",
      email: "E-mail",
      address: "Endereço",
      city: "Cidade",
      region: "Região",
    }).flatMap(([key, label]) =>
      org.details?.[key] ? [label + ": " + org.details[key]] : [],
    );
    chosen.push({
      kind: "Organização",
      target: "/configuracoes",
      body: `${org.name} · ${org.kind}. ${scoped ? "" : `Pacientes: ${page.total ?? page.items.length}. `}Consultas: ${counts.total}. Em revisão: ${counts.drafts}. Aprovadas: ${counts.approved}. ${details.join(" · ")}`,
    });
    chosen.push(
      ...visits.items.map((item) => ({
        kind: "Consulta",
        visitId: item.id,
        patientName: item.patientName,
        date: item.createdAt,
        body: item.title + " · " + item.status,
      })),
    );
  }
  if (!isHelp && !isOverview) {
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
      ai && scoped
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
        const body = normalize(r.body);
        return {
          ...r,
          score:
            terms.filter((term) => body.includes(term)).length * 0.2 +
            Math.max(0, cosine(r.embedding, vector)),
        };
      })
      .sort((a, b) => b.score - a.score);
    chosen.push(
      ...ranked.filter((r) => r.score > 0 || (ai && scoped)).slice(0, 20),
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
    for (const p of profiles) {
      const extras = Object.entries(profileLabels).flatMap(([key, label]) =>
        p.details[key] ? [label + ": " + p.details[key]] : [],
      );
      const custom = p.fields.flatMap((field) =>
        p.custom[field.id] ? [field.label + ": " + p.custom[field.id]] : [],
      );
      chosen.push({
        kind: "Cadastro",
        patientId: p.id,
        patientName: p.name,
        date: p.createdAt,
        body: [
          p.name,
          p.birthDate && "Nascimento: " + p.birthDate,
          p.email && "E-mail: " + p.email,
          p.phone && "Telefone: " + p.phone,
          p.notes,
          ...extras,
          ...custom,
        ]
          .filter(Boolean)
          .join(" · "),
      });
    }
  }
  const fallback =
    "Não encontrei informações suficientes nas fontes deste espaço. Tente selecionar um paciente ou informar um nome e um detalhe da consulta.";
  if (!chosen.length) return { answer: fallback, sources: [], mode: "local" };
  const display = (item, citation) => ({
    citation,
    patientId: item.patientId,
    patientName: item.patientName,
    visitId: item.visitId,
    date: item.date,
    kind: item.kind,
    target: item.target,
    excerpt: item.body.slice(0, 1100),
    start: item.starts_at == null ? null : Number(item.starts_at),
  });
  if (ai) {
    try {
      const result = await answer(org, question, history, chosen);
      const sources = [...new Set(result.sourceIds)]
        .filter((id) => id >= 1 && id <= chosen.length)
        .map((id) => display(chosen[id - 1], id));
      return {
        answer: sources.length ? result.answer : fallback,
        sources,
        mode: "ai",
      };
    } catch (error) {
      return {
        answer:
          "A resposta da IA ficou indisponível. Veja as fontes encontradas.",
        sources: chosen.slice(0, 5).map((r, i) => display(r, i + 1)),
        mode: "local",
        providerError: error.status ? error.message : undefined,
      };
    }
  }
  return {
    answer: isHelp
      ? "Use estes atalhos para acessar os recursos do Gêminios."
      : "Encontrei estas fontes no espaço.",
    sources: chosen.slice(0, 5).map((r, i) => display(r, i + 1)),
    mode: "local",
  };
}
