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
export const defaultModel = "gpt-6.2-sol";
export const models = [defaultModel, "gpt-5.4-mini", "gpt-4.1-mini", "gpt-4o-mini"];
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
  const segments = [];
  for (const line of text.split(/\n+/)) {
    const label = line.match(/^\s*(profissional|paciente|acompanhante)\s*:\s*/i);
    const speaker = label ? label[1].toLowerCase() : "Voz 1";
    for (const part of line.slice(label?.[0].length ?? 0).match(/.{1,1400}/gu) ?? []) {
      if (part.trim())
        segments.push({ id: segments.length, speaker, start: null, end: null, text: part.trim() });
    }
  }
  return segments;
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
  acompanhante: "Acompanhante",
};

export function clinicalSegments(segments, excluded = []) {
  const omitted = new Set(excluded);
  return segments
    .filter((part) => !omitted.has(part.id))
    .map((part) => part.clinicalText ? { ...part, text: part.clinicalText } : part);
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
    "Como prefere ser chamado? Qual é a sua idade?",
  ],
  [
    "context",
    "Identificação",
    "Com quem mora? Como é sua rotina em casa e no trabalho?",
  ],
  ["reason", "Queixa principal", "O que trouxe você hoje?"],
  [
    "goal",
    "Queixa principal",
    "Qual é a sua maior preocupação? O que espera deste atendimento?",
  ],
  [
    "onset",
    "História do problema atual",
    "Quando começou? Foi de repente ou aos poucos? Como evoluiu?",
  ],
  [
    "frequency",
    "História do problema atual",
    "Com que frequência acontece? Quanto tempo dura cada episódio?",
  ],
  [
    "severity",
    "História do problema atual",
    "Onde sente o sintoma? Se for dor, como é, se espalha e qual a intensidade de 0 a 10?",
  ],
  [
    "triggers",
    "História do problema atual",
    "O que costuma desencadear, piorar ou aliviar o sintoma?",
  ],
  [
    "associated",
    "História do problema atual",
    "O que mais sentiu junto? Isso afetou o sono, o trabalho ou outras atividades?",
  ],
  [
    "priorCare",
    "História do problema atual",
    "Já fez exames ou tentou algum tratamento? O que aconteceu?",
  ],
  [
    "conditions",
    "Antecedentes e medicamentos",
    "Tem alguma condição de saúde ou diagnóstico anterior?",
  ],
  [
    "procedures",
    "Antecedentes e medicamentos",
    "Já passou por cirurgias ou internações? Quando e por qual motivo?",
  ],
  [
    "drug",
    "Antecedentes e medicamentos",
    "Quais medicamentos ou suplementos usa? Sabe a dose e a frequência?",
  ],
  [
    "allergies",
    "Antecedentes e medicamentos",
    "Tem alergias ou já teve reação a algum medicamento, alimento ou outra substância? Qual foi a reação?",
  ],
  [
    "habits",
    "Hábitos e contexto de vida",
    "Como estão o sono, a alimentação e a atividade física?",
  ],
  [
    "substances",
    "Hábitos e contexto de vida",
    "Usa álcool, tabaco ou outras substâncias? Com que frequência?",
  ],
  [
    "stress",
    "Hábitos e contexto de vida",
    "Houve mudanças de rotina ou situações de estresse? Com quem pode contar para apoio?",
  ],
  [
    "family",
    "Histórico familiar",
    "Há condições de saúde importantes na família? Quais parentes foram afetados?",
  ],
  [
    "closing",
    "Encerramento",
    "Há algo importante que ainda não conversamos ou alguma dúvida que queira tirar?",
  ],
];

export const intakeEntry = z.object({
  id: z.string().max(80),
  text: z.string().trim().max(2000),
  evidence: z.array(z.number().int().nonnegative()).max(20),
});
