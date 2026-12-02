import { z } from "zod";

export const sections = [
  ["complaint", "Queixa principal"],
  ["history", "História da doença atual"],
  ["background", "Antecedentes pessoais e familiares"],
  ["medications", "Medicações e alergias"],
  ["habits", "Hábitos e contexto social"],
  ["exam", "Exame e observações relatadas"],
  ["plan", "Conduta registrada na conversa"],
];
const entries = Object.fromEntries(
  sections.map(([id]) => [
    id,
    z.object({
      text: z.string().trim().max(10000),
      evidence: z.array(z.number().int().nonnegative()).max(30),
    }),
  ]),
);
export const noteSchema = z.object(entries);
export const roles = [
  "Paciente",
  "Profissional",
  "Acompanhante",
  "Não identificado",
];
export const capturedSchema = z.object({
  name: z.string().max(160),
  birthDate: z.string().max(40),
  email: z.string().max(200),
  phone: z.string().max(50),
});
export const emptyCaptured = { name: "", birthDate: "", email: "", phone: "" };
export const models = ["gpt-4.1-mini", "gpt-4o-mini", "gpt-5.4-mini"];
export const modes = ["diarized", "economy", "manual", "demo"];
export const demoSegments = [
  {
    id: 0,
    speaker: "A",
    start: 0,
    end: 4,
    text: "Laura, o que trouxe você à consulta hoje?",
  },
  {
    id: 1,
    speaker: "B",
    start: 4,
    end: 11,
    text: "A dor de cabeça começou há três dias. Ela piora no fim da tarde e quando passo muito tempo na frente do computador.",
  },
  {
    id: 2,
    speaker: "C",
    start: 11,
    end: 17,
    text: "Ela também me contou que tem dormido só cinco horas nas últimas noites.",
  },
  {
    id: 3,
    speaker: "A",
    start: 17,
    end: 21,
    text: "Usou algum remédio nesses últimos dias?",
  },
  {
    id: 4,
    speaker: "B",
    start: 21,
    end: 28,
    text: "Tomei paracetamol uma vez ontem. Tenho alergia à dipirona, já tive urticária.",
  },
  {
    id: 5,
    speaker: "A",
    start: 28,
    end: 33,
    text: "Vamos registrar a alergia e marcar um retorno na próxima semana.",
  },
];
export const demoSpeakers = {
  A: "Profissional",
  B: "Paciente",
  C: "Acompanhante",
};
export const demoNote = {
  complaint: { text: "Dor de cabeça há três dias.", evidence: [1] },
  history: {
    text: "Piora no fim da tarde e após tempo prolongado no computador.",
    evidence: [1],
  },
  background: { text: "", evidence: [] },
  medications: {
    text: "Relata uso de paracetamol uma vez no dia anterior e antecedente de urticária com dipirona.",
    evidence: [4],
  },
  habits: {
    text: "Acompanhante relata cerca de cinco horas de sono por noite nos últimos dias.",
    evidence: [2],
  },
  exam: { text: "", evidence: [] },
  plan: {
    text: "Profissional registrou a alergia e propôs retorno na semana seguinte.",
    evidence: [5],
  },
};
export function manualSegments(text) {
  return text
    .split(/\n+/)
    .flatMap((line) => line.match(/.{1,1400}/gu) ?? [])
    .map((text, id) => ({
      id,
      speaker: "Voz 1",
      start: null,
      end: null,
      text: text.trim(),
    }))
    .filter((part) => part.text);
}
export const speakerOverridesInput = z.record(
  z.string().regex(/^(0|[1-9]\d*)$/),
  z.union([
    z.object({ voice: z.string().min(1).max(100) }).strict(),
    z.object({ role: z.enum(roles) }).strict(),
  ]),
);

export const voiceReferenceRoles = {
  profissional: "Profissional",
  paciente: "Paciente",
};

export function clinicalSegments(segments, excluded = []) {
  const omitted = new Set(excluded);
  return segments.filter((part) => !omitted.has(part.id));
}

export function transcriptSources(segments, speakers, overrides = {}) {
  return segments.map((part) => {
    const correction = overrides[part.id];
    const voice = correction?.voice ?? part.speaker;
    return {
      id: "segment-" + part.id,
      kind: "Transcrição",
      body: (correction?.role ?? speakers[voice] ?? voice) + " — " + part.text,
      start: part.start,
      end: part.end,
      segmentId: part.id,
    };
  });
}

export function sourcesFor(note, segments, speakers, overrides, excluded) {
  const reports = sections.flatMap(([id, label]) => {
    const entry = note[id];
    if (!entry.text) return [];
    const start =
      segments.find((segment) => segment.id === entry.evidence[0])?.start ??
      null;
    return [
      {
        id: "section-" + id,
        kind: "Relatório",
        body: label + " — " + entry.text,
        start,
      },
    ];
  });
  return [
    ...reports,
    ...transcriptSources(
      clinicalSegments(segments, excluded),
      speakers,
      overrides,
    ),
  ];
}

export const intakeQuestions = [
  [
    "identity",
    "Identificação",
    "Como prefere ser chamado? Qual é a idade, profissão, com quem mora e quem é o contato de emergência?",
  ],
  [
    "reason",
    "Queixa principal",
    "O que trouxe você à consulta? Qual é sua principal preocupação ou expectativa?",
  ],
  [
    "onset",
    "História da doença atual",
    "Quando começou, com que frequência acontece e como evoluiu?",
  ],
  [
    "severity",
    "História da doença atual",
    "Onde ocorre o sintoma e qual a intensidade? O que melhora ou piora?",
  ],
  [
    "priorCare",
    "História da doença atual",
    "Já fez algum exame ou tratamento para isso? Qual foi o resultado?",
  ],
  [
    "conditions",
    "Antecedentes e medicamentos",
    "Há doenças anteriores, cirurgias ou internações?",
  ],
  [
    "drug",
    "Antecedentes e medicamentos",
    "Quais medicamentos, suplementos ou chás utiliza? Tem alergias?",
  ],
  [
    "habits",
    "Hábitos e histórico familiar",
    "Como estão sono, alimentação e atividade física? Há uso de álcool, tabaco ou outras substâncias?",
  ],
  [
    "stress",
    "Hábitos e histórico familiar",
    "Houve mudanças de rotina ou estresse recente?",
  ],
  [
    "family",
    "Hábitos e histórico familiar",
    "Há histórico de doenças na família?",
  ],
];

export const intakeEntry = z.object({
  id: z.string().max(80),
  text: z.string().trim().max(2000),
  evidence: z.array(z.number().int().nonnegative()).max(20),
});
