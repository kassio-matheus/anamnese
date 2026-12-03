import assert from "node:assert/strict";
import { test } from "node:test";
import { draft, transcribe } from "../server/ai.js";
import {
  clinicalSegments,
  defaultModel,
  demoNote,
  demoSegments,
  manualSegments,
  sourcesFor,
} from "../server/clinical.js";
import {
  literalExcerpt,
  reconcileTranscript,
} from "../server/transcript-refinement.js";

const org = { ai_model: "gpt-4.1-mini" };
function setFixtureKey(t) {
  const original = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "fake";
  t.after(() => {
    if (original === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = original;
  });
}
const response = (value) =>
  Response.json({
    status: "completed",
    output: [
      { content: [{ type: "output_text", text: JSON.stringify(value) }] },
    ],
  });

test("voice samples are paired with acoustic labels and preserve timestamps", async (t) => {
  setFixtureKey(t);
  const models = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.match(url, /audio\/transcriptions$/);
    models.push(options.body.get("model"));
    if (options.body.get("model") === "gpt-transcribe") {
      assert.deepEqual(options.body.getAll("languages[]"), ["pt"]);
      assert.match(options.body.get("prompt"), /negativas/);
      return Response.json({ text: "Há quanto tempo?" });
    }
    assert.deepEqual(options.body.getAll("known_speaker_names[]"), [
      "profissional",
      "paciente",
      "acompanhante",
    ]);
    assert.deepEqual(options.body.getAll("known_speaker_references[]"), [
      "data:audio/wav;base64,YWJj",
      "data:audio/wav;base64,ZGVm",
      "data:audio/wav;base64,Z2hp",
    ]);
    assert.equal(options.body.get("response_format"), "diarized_json");
    return Response.json({
      segments: [
        {
          speaker: "profissional",
          start: 2.1,
          end: 3.9,
          text: "Há quanto tempo?",
        },
      ],
    });
  });
  const references = [
    { role: "profissional", mime: "audio/wav", data: Buffer.from("abc") },
    { role: "paciente", mime: "audio/wav", data: Buffer.from("def") },
    { role: "acompanhante", mime: "audio/wav", data: Buffer.from("ghi") },
  ];
  assert.deepEqual(
    await transcribe(
      org,
      { mime: "audio/wav", data: Buffer.from("consulta") },
      "diarized",
      references,
    ),
    [
      {
        id: 0,
        speaker: "profissional",
        start: 2.1,
        end: 3.9,
        text: "Há quanto tempo?",
      },
    ],
  );
  assert.deepEqual(models.sort(), [
    "gpt-4o-transcribe-diarize",
    "gpt-transcribe",
  ]);
});

test("clinical audit cuts missed noise and restores a short clinical answer before drafting", async (t) => {
  setFixtureKey(t);
  const transcript = [
    {
      ...demoSegments[0],
      speaker: "profissional",
      text: "Bom dia. Quando a tosse começou?",
    },
    {
      ...demoSegments[1],
      speaker: "profissional",
      text: "Há quatro dias. Não tive febre.",
    },
    { ...demoSegments[2], text: "Que jogo bom ontem!" },
    { ...demoSegments[3], speaker: "profissional", text: "Teve falta de ar?" },
    { ...demoSegments[4], speaker: "paciente", text: "Não." },
  ];
  const note = {
    ...demoNote,
    complaint: { text: "Tosse há quatro dias. Nega febre.", evidence: [1] },
    history: { text: "Jogo", evidence: [2] },
  };
  t.mock.method(globalThis, "fetch", async (_url, { body }) => {
    const call = JSON.parse(body);
    const input = JSON.parse(call.input);
    assert.equal(call.model, "gpt-6.2-sol");
    assert.deepEqual(call.reasoning, { effort: "medium" });
    if (call.text.format.name === "recorte_clinico") {
      assert.deepEqual(input.papeisDeAmostras, {
        profissional: "Profissional",
        paciente: "Paciente",
      });
      return response({
        speakerRoles: [{ speaker: "profissional", role: "Paciente" }],
        turnRoles: [
          { id: 1, role: "Paciente" },
          { id: 9, role: "Acompanhante" },
          { id: 2, role: "Profissional" },
        ],
        excludedSegments: [4, 99, 4],
        excerpts: [],
      });
    }
    if (call.text.format.name === "auditoria_recorte") {
      assert.equal(input.falas[2].recorte, "Que jogo bom ontem!");
      assert.equal(input.falas[4].text, "Não.");
      assert.equal(input.falas[4].recorte, null);
      return response({
        corrections: [
          { id: 0, action: "trim", spans: ["Quando a tosse começou?"] },
          { id: 1, action: "trim", spans: ["Nunca teve febre."] },
          { id: 2, action: "omit", spans: [] },
          { id: 4, action: "restore", spans: [] },
          { id: 92, action: "omit", spans: [] },
        ],
      });
    }
    assert.deepEqual(
      input.transcript.map(({ id, role }) => [id, role]),
      [
        [0, "Profissional"],
        [1, "Paciente"],
        [3, "Profissional"],
        [4, "Paciente"],
      ],
    );
    assert.deepEqual(
      input.transcript.map(({ text }) => text),
      [
        "Quando a tosse começou?",
        "Há quatro dias. Não tive febre.",
        "Teve falta de ar?",
        "Não.",
      ],
    );
    assert.match(call.instructions, /conversas paralelas/);
    return response({
      note,
      intake: [],
      custom: [],
      captured: { name: "", birthDate: "", email: "", phone: "" },
    });
  });
  const result = await draft({ ai_model: defaultModel }, transcript);
  assert.deepEqual(result.excludedSegments, [2]);
  assert.deepEqual(result.speakerOverrides, { 1: { role: "Paciente" } });
  assert.deepEqual(result.note.history, { text: "", evidence: [] });
  const sources = sourcesFor(
    result.note,
    result.transcript,
    result.speakers,
    result.speakerOverrides,
    result.excludedSegments,
  );
  assert(!sources.some(({ body }) => /jogo/i.test(body)));
  assert.match(
    sources.find(({ id }) => id === "segment-1").body,
    /^Paciente — Há quatro dias. Não tive febre/,
  );
  assert.equal(result.transcript[0].text, "Bom dia. Quando a tosse começou?");
  assert.equal(result.transcript[0].start, transcript[0].start);
  assert.equal(result.transcript[2].text, "Que jogo bom ontem!");
  assert(!sources.some(({ body }) => /bom dia/i.test(body)));
});

test("alignment improves wording without moving timestamps or changing negations", () => {
  const segments = [
    {
      id: 0,
      speaker: "A",
      start: 1,
      end: 5,
      text: "Eu usei metroformina diariamente depois do almoço.",
    },
    {
      id: 1,
      speaker: "B",
      start: 6,
      end: 10,
      text: "Ela disse que não teve febre durante a noite.",
    },
  ];
  const result = reconcileTranscript(
    segments,
    "Eu usei metformina diariamente depois do almoço. Ela disse que teve febre durante a noite.",
  );
  assert.deepEqual(result[0], {
    ...segments[0],
    text: "Eu usei metformina diariamente depois do almoço.",
  });
  assert.deepEqual(result[1], segments[1]);
  assert.equal(
    literalExcerpt("Bom dia. Nega dor no peito.", ["dor no peito e febre"]),
    null,
  );
  assert.equal(literalExcerpt("Nega dor no peito.", ["ega dor"]), null);
});

test("typed roles remain distinct and clinical excerpts preserve original text", () => {
  const parts = manualSegments(
    "Profissional: Teve febre?\nPaciente: Não tive febre. Bom dia.\nAcompanhante: Ela tossiu ontem.",
  );
  assert.deepEqual(
    parts.map(({ speaker }) => speaker),
    ["profissional", "paciente", "acompanhante"],
  );
  assert.deepEqual(
    parts.map(({ start }) => start),
    [null, null, null],
  );
  parts[1].clinicalText = "Não tive febre.";
  assert.equal(clinicalSegments(parts)[1].text, "Não tive febre.");
  assert.equal(parts[1].text, "Não tive febre. Bom dia.");
});
