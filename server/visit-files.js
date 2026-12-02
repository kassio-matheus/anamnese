import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import sharp from "sharp";
import { z } from "zod";
import { clinicalSegments, sections, transcriptSources } from "./clinical.js";
import { query } from "./db.js";
import { httpError } from "./security.js";

const run = promisify(execFile);
const timePoint = z.number().min(0).max(14400);
export const clipInput = z.union([
  z.object({ trecho: z.number().int().nonnegative() }).strict(),
  z.object({ inicio: timePoint, fim: timePoint }).strict(),
]);
export const fileKinds = ["pdf", "imagem", "audio", "recorte", "transcricao"];
const labels = {
  pdf: ["pdf", "PDF da anamnese"],
  imagem: ["image", "Resumo da consulta em PNG"],
  audio: ["audio", "Áudio da consulta"],
  recorte: ["audio", "Recorte de áudio"],
  transcricao: ["text", "Transcrição clínica em TXT"],
};
const formats = {
  "audio/webm": ["matroska", "webm"],
  "audio/mp4": ["mov", "m4a"],
  "audio/m4a": ["mov", "m4a"],
  "audio/wav": ["wav", "wav"],
  "audio/mpeg": ["mp3", "mp3"],
  "audio/ogg": ["ogg", "ogg"],
  "audio/flac": ["flac", "flac"],
};
export const clock = (seconds) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

export function checkVisitFile(record, kind) {
  if (kind === "pdf" && record.status !== "approved")
    throw httpError(409, "Aprove a anamnese antes de gerar o PDF.");
  if (kind === "imagem" && !record.note)
    throw httpError(
      409,
      "O resumo ainda não está disponível para gerar a imagem.",
    );
  if (["audio", "recorte"].includes(kind) && !record.hasAudio)
    throw httpError(404, "A consulta não tem gravação.");
  if (kind === "transcricao" && !record.transcript?.length)
    throw httpError(409, "A transcrição ainda não está disponível.");
}

export function clipBounds(record, input) {
  checkVisitFile(record, "recorte");
  let { inicio, fim } = input;
  if (input.trecho != null) {
    const part = record.transcript?.find((s) => s.id === input.trecho);
    if (!Number.isFinite(part?.start) || !Number.isFinite(part?.end))
      throw httpError(
        422,
        "Esse trecho não tem início e fim no áudio. Informe os dois tempos do recorte.",
      );
    inicio = part.start;
    fim = part.end;
  }
  if (
    !Number.isFinite(inicio) ||
    !Number.isFinite(fim) ||
    inicio < 0 ||
    fim <= inicio ||
    fim > 14400 ||
    fim - inicio > 90
  )
    throw httpError(422, "Informe um intervalo válido de até 90 segundos.");
  return { inicio, fim };
}

export function visitAttachment(record, kind, interval) {
  checkVisitFile(record, kind);
  const path = "/visits/" + record.id;
  const status =
    record.status === "approved" ? "Anamnese aprovada" : "Em revisão";
  let suffix = {
    pdf: "/pdf",
    imagem: "/files/imagem",
    audio: "/audio",
    recorte: "/files/recorte",
    transcricao: "/files/transcricao",
  }[kind];
  let description = kind === "imagem" ? status : record.title;
  if (kind === "recorte") {
    const { inicio, fim } = clipBounds(record, interval);
    suffix += "?" + new URLSearchParams({ inicio, fim });
    description = clock(inicio) + " a " + clock(fim);
  }
  return {
    type: labels[kind][0],
    title: labels[kind][1],
    description,
    path: path + suffix,
    visitId: record.id,
    patientId: record.patientId,
    patientName: record.patientName,
  };
}

export async function visitAudio(record) {
  checkVisitFile(record, "audio");
  if (record.mode === "demo")
    return {
      mime: "audio/wav",
      data: await readFile(new URL("./demo-audio.wav", import.meta.url)),
    };
  const {
    rows: [file],
  } = await query("SELECT mime,data FROM geminios.audio WHERE visit_id=$1", [
    record.id,
  ]);
  if (!file) throw httpError(404, "A gravação não está mais disponível.");
  return file;
}
export const audioExtension = (mime) => formats[mime]?.[1] ?? "audio";

let activeClips = 0;
export async function audioClip(record, input) {
  const { inicio, fim } = clipBounds(record, input);
  if (activeClips >= 2)
    throw httpError(503, "Há outros recortes em andamento. Tente novamente.");
  activeClips++;
  let directory;
  try {
    const { mime, data } = await visitAudio(record);
    const format = formats[mime]?.[0];
    if (!format)
      throw httpError(422, "O formato da gravação não permite gerar recortes.");
    directory = await mkdtemp(join(tmpdir(), "geminesis-clip-"));
    const source = join(directory, "source");
    const output = join(directory, "clip.wav");
    await writeFile(source, data, { mode: 0o600 });
    try {
      await run(
        process.env.FFMPEG_PATH || "ffmpeg",
        [
          "-hide_banner",
          "-loglevel",
          "error",
          "-nostdin",
          "-protocol_whitelist",
          "file",
          "-f",
          format,
          "-ss",
          String(inicio),
          "-i",
          source,
          "-t",
          String(fim - inicio),
          "-map",
          "0:a:0",
          "-vn",
          "-ac",
          "1",
          "-ar",
          "24000",
          "-c:a",
          "pcm_s16le",
          "-threads",
          "1",
          output,
        ],
        { timeout: 15000, maxBuffer: 256 * 1024 },
      );
    } catch (error) {
      if (error.code === "ENOENT")
        throw httpError(
          503,
          "A geração de recortes está indisponível neste ambiente.",
        );
      throw httpError(422, "Não foi possível recortar este arquivo de áudio.");
    }
    const result = await readFile(output);
    if (result.length <= 100 || result.length < 48000 * (fim - inicio - 0.05))
      throw httpError(422, "O intervalo está fora da gravação.");
    return result;
  } finally {
    activeClips--;
    if (directory) await rm(directory, { recursive: true, force: true });
  }
}

export const localDate = (date) =>
  new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "America/Maceio",
  }).format(new Date(date));

export function clinicalText(record) {
  checkVisitFile(record, "transcricao");
  const segments = clinicalSegments(record.transcript, record.excludedSegments);
  return [
    "GEMINESIS · TRANSCRIÇÃO CLÍNICA",
    record.title,
    record.patientName,
    localDate(record.createdAt),
    record.status === "approved" ? "Anamnese aprovada" : "Em revisão",
    "",
    ...transcriptSources(
      segments,
      record.speakers,
      record.speakerOverrides,
    ).map(
      ({ start, body }) =>
        (start == null ? "" : "[" + clock(start) + "] ") + body,
    ),
  ]
    .filter((line) => line != null)
    .join("\n");
}

const xml = (text) =>
  String(text)
    .replace(
      /[&<>"']/g,
      (char) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&apos;",
        })[char],
    )
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
function imageLines(text, limit, width = 55) {
  const words = text.trim().split(/\s+/);
  const lines = [];
  let line = "";
  for (const word of words) {
    if (word.length >= width) {
      if (line) lines.push(line);
      lines.push(word.slice(0, width - 1) + "…");
      line = "";
    } else if (line.length + word.length + 1 > width) {
      lines.push(line);
      line = word;
    } else line += (line ? " " : "") + word;
    if (lines.length >= limit) break;
  }
  if (line) lines.push(line);
  const clipped = lines.slice(0, limit);
  if (lines.length >= limit && text.replace(/\s+/g, " ") !== clipped.join(" "))
    clipped[clipped.length - 1] = clipped.at(-1).replace(/…$/, "") + "…";
  return clipped;
}

export async function summaryImage(record) {
  checkVisitFile(record, "imagem");
  const text = (x, y, size, color, value, weight = 400) =>
    `<text x="${x}" y="${y}" fill="${color}" font-size="${size}" font-weight="${weight}">${xml(value)}</text>`;
  const blocks = [];
  let y = 235;
  for (const [id, label] of sections) {
    const summary = record.note[id]?.text;
    if (!summary) continue;
    const lines = imageLines(summary, 4);
    const height = 78 + 29 * lines.length;
    blocks.push(
      `<rect x="56" y="${y}" width="968" height="${height}" rx="18" fill="#fff" stroke="#dbe7e0"/>`,
    );
    blocks.push(text(85, y + 43, 26, "#175c46", label, 700));
    lines.forEach((line, i) =>
      blocks.push(text(85, y + 82 + i * 29, 22, "#203c32", line)),
    );
    y += height + 15;
  }
  if (!blocks.length)
    blocks.push(text(60, y + 43, 24, "#546960", "Nenhuma seção preenchida."));
  const status = record.status === "approved" ? "APROVADA" : "EM REVISÃO";
  const name = imageLines(record.patientName || "Paciente", 1, 39)[0];
  const title = imageLines(record.title, 1)[0];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="${y + 90}" font-family="DejaVu Sans, sans-serif">
    <rect width="100%" height="100%" fill="#f0f7f3"/><rect width="100%" height="207" fill="#13493a"/>
    ${text(56, 52, 18, "#a8e8d1", "GEMINESIS  /  " + status, 700)}
    ${text(56, 106, 37, "#ffffff", name, 700)}
    ${text(56, 151, 23, "#d5ebe1", title)}
    ${text(56, 183, 18, "#d5ebe1", localDate(record.createdAt))}
    ${blocks.join("")}
    ${text(57, y + 63, 17, "#4e685d", "Imagem resumida · Consulte a anamnese completa no Geminesis.")}
    </svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

export function visitsCSV(items) {
  const statuses = {
    draft: "Em revisão",
    approved: "Aprovada",
    failed: "Falha",
    processing: "Processando",
    queued: "Na fila",
  };
  const cell = (value) => {
    let text = String(value ?? "");
    if (/^\s*[=+\-@]|^[\t\r\n]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return (
    "\ufeff" +
    [
      ["Data e hora", "Paciente", "Consulta", "Situação"],
      ...items.map((item) => [
        localDate(item.createdAt),
        item.patientName,
        item.title,
        statuses[item.status] ?? item.status,
      ]),
    ]
      .map((row) => row.map(cell).join(";"))
      .join("\r\n")
  );
}
