import { test } from "node:test";
import assert from "node:assert/strict";
import {
  demoNote,
  demoSegments,
  demoSpeakers,
  manualSegments,
  noteSchema,
  sourcesFor,
} from "../server/clinical.js";
import { seal, unseal } from "../server/security.js";

test("approved sources preserve both clinical text and original speaker timestamps", () => {
  const note = noteSchema.parse(demoNote);
  const sources = sourcesFor(note, demoSegments, demoSpeakers);
  const report = sources.find((source) => source.id === "section-medications");
  const quote = sources.find((source) => source.id === "segment-4");
  assert.equal(report.start, 21);
  assert.equal(quote.start, 21);
  assert.match(report.body, /dipirona/i);
  assert.match(quote.body, /^Paciente .* urticária/);
  assert.equal(
    sources.some((source) => source.id === "section-exam"),
    false,
  );
});

test("pasted transcript yields stable source IDs without simulated timestamps", () => {
  const chunks = manualSegments(
    "Paciente relata dor.\n\nAcompanhante estava presente.",
  );
  assert.deepEqual(
    chunks.map(({ id, start }) => [id, start]),
    [
      [0, null],
      [1, null],
    ],
  );
});

test("organization keys are randomized and authenticated at rest", () => {
  const previous = process.env.APP_ENCRYPTION_KEY;
  process.env.APP_ENCRYPTION_KEY = "a".repeat(64);
  try {
    const secret = "example-secret-for-test";
    const first = seal(secret),
      second = seal(secret);
    assert.notEqual(first, second);
    assert.equal(unseal(first), secret);
    const [iv, tag, data] = first.split(".");
    const altered = (tag.startsWith("a") ? "b" : "a") + tag.slice(1);
    assert.throws(() => unseal([iv, altered, data].join(".")));
  } finally {
    if (previous === undefined) delete process.env.APP_ENCRYPTION_KEY;
    else process.env.APP_ENCRYPTION_KEY = previous;
  }
});

test("a voice correction applies only to its utterance and preserves timestamps", () => {
  const sources = sourcesFor(demoNote, demoSegments, demoSpeakers, {
    1: { voice: "C" },
    3: { role: "Paciente" },
  });
  const changed = sources.find(({ id }) => id === "segment-1");
  assert.match(changed.body, /^Acompanhante — A dor/);
  assert.equal(changed.start, 4);
  assert.match(
    sources.find(({ id }) => id === "segment-3").body,
    /^Paciente — Usou/,
  );
  assert.match(
    sources.find(({ id }) => id === "segment-4").body,
    /^Paciente — Tomei/,
  );
  assert.equal(demoSegments[1].speaker, "B");
});
