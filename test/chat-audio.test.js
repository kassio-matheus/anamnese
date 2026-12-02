import assert from "node:assert/strict";
import { test } from "node:test";
import { prepareChatAudio } from "../server/chat-audio.js";
import { transcribeQuestion } from "../server/ai.js";

function pcmWav(sample, seconds = 1) {
  const rate = 24000;
  const frames = Math.floor(rate * seconds);
  const data = Buffer.alloc(44 + frames * 2);
  data.write("RIFF", 0);
  data.writeUInt32LE(data.length - 8, 4);
  data.write("WAVEfmt ", 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate * 2, 28);
  data.writeUInt16LE(2, 32);
  data.writeUInt16LE(16, 34);
  data.write("data", 36);
  data.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) data.writeInt16LE(sample(i), 44 + i * 2);
  return { mime: "audio/wav", data };
}

test("dictation rejects silent and too-short recordings before uploading", () => {
  assert.throws(() => prepareChatAudio(pcmWav(() => 0)), /não detectei som/i);
  assert.throws(
    () => prepareChatAudio(pcmWav(() => 9000)),
    /não detectei som/i,
  );
  assert.throws(
    () => prepareChatAudio(pcmWav(() => 150, 0.1)),
    /curta demais/i,
  );
});

test("dictation raises quiet levels without changing the recording length or loud passages", () => {
  const quiet = pcmWav((i) => (i % 2 ? 100 : -100));
  const improved = prepareChatAudio(quiet);
  assert.equal(improved.data.length, quiet.data.length);
  assert.equal(improved.data.readInt16LE(44), -800);
  assert.equal(quiet.data.readInt16LE(44), -100);
  const clear = pcmWav((i) => (i % 2 ? 18000 : -18000));
  assert.equal(prepareChatAudio(clear), clear);
});

test("dictation sends Portuguese context and preserves the provider transcript without truncation", async (t) => {
  const org = { ai_key: null };
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = "synthetic-key";
  t.after(() => {
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  });
  const text = "Pergunta fictícia. ".repeat(90).trim();
  t.mock.method(globalThis, "fetch", async (url, { body }) => {
    assert.match(url, /\/audio\/transcriptions$/);
    assert.equal(body.get("model"), "gpt-transcribe");
    assert.deepEqual(body.getAll("languages[]"), ["pt"]);
    assert.equal(body.get("language"), null);
    assert.equal(body.get("keywords[]"), "Ana Luísa");
    assert.equal(body.get("file").name, "pergunta.wav");
    assert.match(body.get("prompt"), /somente o que for audível/);
    return Response.json({ text });
  });
  assert.equal(
    await transcribeQuestion(
      org,
      pcmWav(() => 0),
      "Ana <\nLuísa>",
    ),
    text,
  );
});
