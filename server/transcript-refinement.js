const normalized = (word) =>
  word.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("pt-BR");
const words = (text) =>
  [...text.matchAll(/[\p{L}\p{N}]+/gu)].map((word) => ({
    value: normalized(word[0]),
    index: word.index,
    end: word.index + word[0].length,
  }));

export function reconcileTranscript(segments, reference) {
  if (typeof reference !== "string" || !reference.trim()) return segments;
  const tokens = words(reference);
  const positions = new Map();
  for (let index = 0; index < tokens.length - 1; index++) {
    const key = tokens[index].value + " " + tokens[index + 1].value;
    if (!positions.has(key)) positions.set(key, []);
    positions.get(key).push(index);
  }
  let cursor = 0;
  return segments.map((segment) => {
    const terms = words(segment.text).map(({ value }) => value);
    if (terms.length < 5) return segment;
    const first = terms.slice(0, 2).join(" ");
    const last = terms.slice(-2).join(" ");
    const starts = positions.get(first) ?? [];
    const ends = positions.get(last) ?? [];
    const start = starts.find(
      (index) => index >= cursor && index <= cursor + 40,
    );
    if (start === undefined) return segment;
    const end = ends.find(
      (index) =>
        index >= start + Math.max(2, terms.length - 4) &&
        index <= start + terms.length,
    );
    if (end === undefined) return segment;
    const matching = tokens.slice(start, end + 2);
    const interior = matching.slice(2, -2).map(({ value }) => value);
    // Keep the acoustic text if the passes disagree on negations or numbers.
    const sensitive = (tokens) =>
      tokens
        .filter((word) =>
          /\d|^(nao|nem|nunca|nega|negou|sem|zero|um|uma|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|cem|mil)$/.test(
            word,
          ),
        )
        .join(" ");
    if (
      Math.abs(matching.length - terms.length) > 2 ||
      interior.filter((word) => terms.includes(word)).length <
        (terms.length - 4) * 0.65 ||
      sensitive(terms) !== sensitive(matching.map(({ value }) => value))
    )
      return segment;
    cursor = end + 2;
    const tail =
      reference
        .slice(matching.at(-1).end, tokens[cursor]?.index)
        .match(/^[.?!…,:;]+/u)?.[0] ?? "";
    const text =
      reference.slice(tokens[start].index, matching.at(-1).end) + tail;
    return { ...segment, text };
  });
}

export function literalExcerpt(text, spans) {
  if (!spans.length) return null;
  const selected = [];
  let cursor = 0;
  for (const raw of spans) {
    const span = raw.trim();
    const index = text.indexOf(span, cursor);
    if (!span || index < 0) return null;
    if (
      (index > 0 &&
        /[\p{L}\p{N}]/u.test(text[index - 1]) &&
        /^[\p{L}\p{N}]/u.test(span)) ||
      (/[\p{L}\p{N}]/u.test(text[index + span.length] ?? "") &&
        /[\p{L}\p{N}]$/u.test(span))
    )
      return null;
    selected.push(span);
    cursor = index + span.length;
  }
  const excerpt = selected.join(" … ");
  return excerpt === text ? null : excerpt;
}
