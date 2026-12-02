import assert from "node:assert/strict";
import { test } from "node:test";
import { draft, transcribe } from "../server/ai.js";
import { demoNote, demoSegments, sourcesFor } from "../server/clinical.js";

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
  t.mock.method(globalThis, "fetch", async (url, options) => {
    assert.match(url, /audio\/transcriptions$/);
    assert.deepEqual(options.body.getAll("known_speaker_names[]"), [
      "profissional",
      "paciente",
    ]);
    assert.deepEqual(options.body.getAll("known_speaker_references[]"), [
      "data:audio/wav;base64,YWJj",
      "data:audio/wav;base64,ZGVm",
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
});

test("clinical review keeps mixed clinical speech, omits small talk and corrects a mislabeled turn", async (t) => {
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
  ];
  const note = {
    ...demoNote,
    complaint: { text: "Tosse há quatro dias. Nega febre.", evidence: [1] },
    history: { text: "Jogo", evidence: [2] },
  };
  t.mock.method(globalThis, "fetch", async (_url, { body }) => {
    const call = JSON.parse(body);
    const input = JSON.parse(call.input);
    if (call.text.format.name === "recorte_clinico") {
      assert.deepEqual(input.papeisDeAmostras, {
        profissional: "Profissional",
      });
      return response({
        speakerRoles: [{ speaker: "profissional", role: "Paciente" }],
        turnRoles: [
          { id: 1, role: "Paciente" },
          { id: 9, role: "Acompanhante" },
          { id: 2, role: "Profissional" },
        ],
        excludedSegments: [2, 99, 2],
      });
    }
    assert.deepEqual(
      input.transcript.map(({ id, role }) => [id, role]),
      [
        [0, "Profissional"],
        [1, "Paciente"],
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
  const result = await draft(org, transcript);
  assert.deepEqual(result.excludedSegments, [2]);
  assert.deepEqual(result.speakerOverrides, { 1: { role: "Paciente" } });
  assert.deepEqual(result.note.history, { text: "", evidence: [] });
  const sources = sourcesFor(
    result.note,
    transcript,
    result.speakers,
    result.speakerOverrides,
    result.excludedSegments,
  );
  assert(!sources.some(({ body }) => /jogo/i.test(body)));
  assert.match(
    sources.find(({ id }) => id === "segment-1").body,
    /^Paciente — Há quatro dias. Não tive febre/,
  );
  assert.equal(transcript[2].text, "Que jogo bom ontem!");
});
