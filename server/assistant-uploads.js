import { extname } from "node:path";
import { transcribeAttachedAudio } from "./ai.js";
import { httpError } from "./security.js";

const imageTypes = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
};
const officeTypes = {
  ".docx":
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx":
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const audioExtensions = new Set([
  ".wav",
  ".m4a",
  ".mp3",
  ".ogg",
  ".webm",
  ".flac",
  ".mp4",
  ".mpeg",
]);
const plainTypes = new Set([".txt", ".md", ".csv", ".json"]);
export const assistantUploadLimit = 5 * 1024 * 1024;
const decoder = new TextDecoder("utf-8", { fatal: true });
const encode = (mime, data) =>
  "data:" + mime + ";base64," + data.toString("base64");

function identify(file, audioValidator) {
  const name = file.originalname
    .split(/[\\/]/)
    .at(-1)
    .replace(/[\u0000-\u001f]/g, "")
    .slice(-160);
  const extension = extname(name).toLowerCase();
  const data = file.buffer;
  const starts = (bytes) =>
    data.subarray(0, bytes.length).equals(Buffer.from(bytes));
  const fail = () =>
    httpError(
      422,
      "Formato inválido ou não reconhecido no anexo " + name + ".",
    );
  const image = imageTypes[extension];
  if (image) {
    const allowed =
      extension === ".png"
        ? starts([137, 80, 78, 71, 13, 10, 26, 10])
        : extension === ".webp"
          ? data.toString("ascii", 0, 4) === "RIFF" &&
            data.toString("ascii", 8, 12) === "WEBP"
          : starts([255, 216, 255]);
    if (!allowed) throw fail();
    return {
      name,
      part: {
        type: "input_image",
        image_url: encode(image, data),
        detail: "auto",
      },
    };
  }
  if (extension === ".pdf" || officeTypes[extension]) {
    if (extension === ".pdf" ? !starts("%PDF-") : !starts([80, 75, 3, 4]))
      throw fail();
    return {
      name,
      part: {
        type: "input_file",
        filename: name,
        file_data: encode(officeTypes[extension] ?? "application/pdf", data),
      },
    };
  }
  if (plainTypes.has(extension)) {
    if (data.length > 100000)
      throw httpError(413, "Anexos de texto podem ter até 100 KB.");
    let text;
    try {
      text = decoder.decode(data);
    } catch {
      throw fail();
    }
    if (!text.trim() || text.includes("\0")) throw fail();
    return {
      name,
      part: {
        type: "input_text",
        text: JSON.stringify({ arquivo: name, conteudo: text }),
      },
    };
  }
  if (audioExtensions.has(extension))
    return { name, audio: audioValidator(file) };
  throw fail();
}

export async function prepareAssistantUploads(
  org,
  files,
  audioValidator,
  signal,
) {
  if (files.reduce((sum, file) => sum + file.size, 0) > 12 * 1024 * 1024)
    throw httpError(413, "Os anexos juntos podem ter até 12 MB.");
  const uploads = files.map((file) => identify(file, audioValidator));
  return Promise.all(
    uploads.map(async ({ name, part, audio }) => {
      if (part) return { name, part };
      const text = await transcribeAttachedAudio(
        org,
        { mime: audio.mime, data: audio.buffer },
        signal,
      );
      return {
        name,
        part: {
          type: "input_text",
          text: JSON.stringify({ arquivo: name, transcricao: text }),
        },
      };
    }),
  );
}
