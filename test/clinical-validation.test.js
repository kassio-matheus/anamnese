import assert from "node:assert/strict";
import { test } from "node:test";
import {
  demoNote,
  manualSegments,
  noteSchema,
  sourcesFor,
} from "../server/clinical.js";

test("uma transcrição vazia ou composta por espaços não cria falas", () => {
  assert.deepEqual(manualSegments(" \n\t\n"), []);
});

test("uma fala longa mantém o conteúdo e os caracteres Unicode ao ser dividida", () => {
  const line = "á".repeat(1399) + "🩺" + "fim";
  const segments = manualSegments(line);
  assert.deepEqual(
    segments.map((s) => s.text),
    [line.slice(0, -3), "fim"],
  );
  assert.deepEqual(
    segments.map((s) => s.id),
    [0, 1],
  );
  assert.ok(segments.every((s) => s.start === null && s.end === null));
});

test("a nota aceita evidência zero e rejeita índices negativos ou fracionários", () => {
  const note = (id) => ({
    ...demoNote,
    complaint: { text: "  revisão  ", evidence: [id] },
  });
  assert.deepEqual(noteSchema.parse(note(0)).complaint, {
    text: "revisão",
    evidence: [0],
  });
  for (const id of [-1, 1.5])
    assert.equal(noteSchema.safeParse(note(id)).success, false);
});

test("fontes preservam o instante zero e a identificação original de uma voz sem papel", () => {
  const note = { ...demoNote, complaint: { text: "Retorno", evidence: [0] } };
  const segments = [
    { id: 0, start: 0, end: 2, speaker: "Voz A", text: "Quero retornar." },
  ];
  const sources = sourcesFor(note, segments, {});
  assert.equal(
    sources.find((item) => item.id === "section-complaint").start,
    0,
  );
  assert.deepEqual(
    sources.find((item) => item.id === "segment-0"),
    {
      id: "segment-0",
      kind: "Transcrição",
      body: "Voz A — Quero retornar.",
      start: 0,
      end: 2,
      segmentId: 0,
    },
  );
});
