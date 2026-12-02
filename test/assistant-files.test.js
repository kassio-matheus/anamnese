import assert from "node:assert/strict";
import { test } from "node:test";
import { audioExcerpt } from "../server/chat.js";
import {
  clipBounds,
  visitAttachment,
  clinicalText,
  summaryImage,
  visitsCSV,
} from "../server/visit-files.js";
import { prepareAssistantUploads } from "../server/assistant-uploads.js";
import {
  approveSavedInput,
  draftSnapshot,
  proposeApproval,
} from "../server/assistant-actions.js";
import { demoNote, demoSegments, demoSpeakers } from "../server/clinical.js";

const record = {
  id: "34b50602-2411-471e-bbd6-f45cc9669c46",
  patientId: "7828515e-fc36-4a77-8c36-d84967563395",
  title: "Primeira consulta",
  patientName: "Pessoa & exemplo",
  status: "draft",
  revision: 5,
  createdAt: "2026-12-02T17:00:00Z",
  hasAudio: true,
  note: demoNote,
  transcript: demoSegments,
  speakers: demoSpeakers,
  speakerOverrides: {},
  excludedSegments: [0],
  intake: [],
};

test("approval exposes a saved revision and an accurate preview without authoring a clinical note", () => {
  assert.equal(approveSavedInput.safeParse({ revision: 5 }).success, false);
  assert.throws(() => draftSnapshot(record, 4), { status: 409 });
  assert.throws(() => proposeApproval({ ...record, status: "approved" }), {
    status: 409,
  });
  const action = proposeApproval(record, ["pdf", "imagem", "pdf"]);
  assert.deepEqual(action.data, { revision: 5, confirmed: true });
  assert(action.preview.some((item) => item.text === demoNote.complaint.text));
  assert.deepEqual(
    action.attachmentsAfter.map((item) => item.type),
    ["pdf", "image"],
  );
  assert.equal(record.status, "draft");
});

test("audio clips resolve exact source times and validate bounds; transcripts remain clinical", () => {
  assert.deepEqual(clipBounds(record, { trecho: 4 }), { inicio: 21, fim: 28 });
  assert.throws(() => clipBounds(record, { trecho: 90 }), { status: 422 });
  assert.throws(() => clipBounds(record, { inicio: 12, fim: 2 }), {
    status: 422,
  });
  assert.throws(() => clipBounds(record, { inicio: 0, fim: 91 }), {
    status: 422,
  });
  assert.throws(() => visitAttachment(record, "pdf"), { status: 409 });
  assert.match(
    visitAttachment(record, "recorte", { trecho: 4 }).path,
    /inicio=21&fim=28/,
  );
  const text = clinicalText(record);
  assert.match(text, /\[0:21\] Paciente/);
  assert.doesNotMatch(text, /que trouxe você/);
});

test("snapshot exports a real PNG and CSV spreadsheet cells cannot begin with formulas", async () => {
  const data = await summaryImage(record);
  assert.deepEqual([...data.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const csv = visitsCSV([
    { ...record, title: "=SOMA(1;2)", patientName: 'A "B"' },
  ]);
  assert.match(csv, /"A ""B"""/);
  assert.match(csv, /"'=SOMA\(1;2\)"/);
});

const upload = (name, data) => ({
  originalname: name,
  buffer: Buffer.from(data),
  size: Buffer.byteLength(data),
});
test("converts supported attachments to model inputs without exposing a file URL", async () => {
  const files = [
    upload("nota.pdf", "%PDF-1.7"),
    upload("teste.txt", "Relato fictício"),
  ];
  const result = await prepareAssistantUploads({}, files, () =>
    assert.fail("No audio expected"),
  );
  assert.match(result[0].part.file_data, /^data:application\/pdf;base64,/);
  assert.match(result[1].part.text, /Relato fictício/);
  await assert.rejects(
    prepareAssistantUploads({}, [upload("invalido.pdf", "<html>")]),
    { status: 422 },
  );
});

test("specific audio requests resolve real timestamps, while ambiguous matches stay unresolved", () => {
  assert.deepEqual(
    audioExcerpt(record, "Traga só o áudio da fala sobre dipirona e urticária"),
    { trecho: 4 },
  );
  assert.deepEqual(audioExcerpt(record, "Recorte de 0:21 a 0:28"), {
    inicio: 21,
    fim: 28,
  });
  const ambiguous = {
    ...record,
    transcript: [
      record.transcript[4],
      { ...record.transcript[4], id: 99, start: 1, end: 3 },
    ],
  };
  assert.equal(audioExcerpt(ambiguous, "Recorte o áudio sobre dipirona"), null);
});
