import { httpError } from "./security.js";

// Safari and Chrome produce different containers. PCM recordings can also
// be checked and leveled locally, before any request to the provider.
export function prepareChatAudio(audio) {
  const { mime, data } = audio;
  if (mime !== "audio/wav") return audio;

  let format, samples;
  for (let offset = 12; offset + 8 <= data.length; ) {
    const label = data.toString("ascii", offset, offset + 4);
    const length = data.readUInt32LE(offset + 4);
    const start = offset + 8;
    const end = start + length;
    if (end > data.length) break;
    if (label === "fmt " && length >= 16) format = data.subarray(start, end);
    if (label === "data") samples = { start, end };
    if (format && samples) break;
    offset = end + (length % 2);
  }
  if (
    !format ||
    !samples ||
    format.readUInt16LE(0) !== 1 ||
    format.readUInt16LE(14) !== 16
  )
    return audio;
  const channels = format.readUInt16LE(2),
    rate = format.readUInt32LE(4);
  if (channels < 1 || channels > 8 || rate < 8000 || rate > 192000)
    return audio;
  const count = Math.floor((samples.end - samples.start) / 2);
  if (count < rate * channels * 0.25)
    throw httpError(
      422,
      "A gravação ficou curta demais. Grave a pergunta completa.",
    );
  const windowSize = Math.round(rate / 50) * channels;
  let peak = 0,
    rms = 0;
  for (let index = 0; index < count; index += windowSize) {
    const length = Math.min(windowSize, count - index);
    let sum = 0,
      squares = 0;
    for (let j = 0; j < length; j++) {
      const amplitude = data.readInt16LE(samples.start + (index + j) * 2);
      sum += amplitude;
      squares += amplitude * amplitude;
      peak = Math.max(peak, Math.abs(amplitude));
    }
    rms = Math.max(
      rms,
      Math.sqrt(Math.max(0, squares / length - (sum / length) ** 2)),
    );
  }
  if (rms < 14)
    throw httpError(
      422,
      "Não detectei som do microfone. Confira o dispositivo e grave novamente.",
    );
  const gain = Math.min(8, 4200 / rms, 28000 / peak);
  if (gain < 1.05) return audio;
  const normalized = Buffer.from(data);
  for (let index = 0; index < count; index++) {
    const position = samples.start + index * 2;
    normalized.writeInt16LE(
      Math.round(data.readInt16LE(position) * gain),
      position,
    );
  }
  return { mime, data: normalized };
}
