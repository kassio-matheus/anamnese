import {
  beginTurn,
  deleteThread,
  finishTurn,
  releaseTurn,
  renameThread,
  saveOutcome,
  showThread,
  startThread,
  threadList,
} from "./chat-threads.js";
import {
  uuid,
  string,
  opt,
  orgInput,
  patientInput,
  patientPatch,
} from "./inputs.js";
import express from "express";
import helmet from "helmet";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { initialize, query, transaction } from "./db.js";
import {
  account,
  httpError,
  organization,
  owner,
  seal,
  openWorkspace,
  workspaceLink,
} from "./security.js";
import { patientPage, patient } from "./crm.js";
import { detailedPatient, fieldsFor, savePatient } from "./patient-details.js";
import { hasAI, verifyKey, keyFor, transcribeQuestion } from "./ai.js";
import { withDemoAI } from "./demo-assistant.js";
import { featuredDemoVisit, publishDemoData, seedDemoData } from "./demo-data.js";
import {
  createVisit,
  correctApprovedSpeakers,
  downloadPDF,
  listVisits,
  overview,
  retryVisit,
  redrawVisit,
  saveReview,
  startWorker,
  visit,
} from "./visits.js";
import {
  intakeEntry,
  intakeQuestions,
  models,
  modes,
  noteSchema,
  roles,
  sections,
  speakerOverridesInput,
} from "./clinical.js";
import { prepareChatAudio } from "./chat-audio.js";
import { ask } from "./assistant.js";
import { historyExportInput } from "./assistant-tools.js";
import {
  approveSaved,
  approveSavedInput,
  changeNote,
  changeVoice,
  noteChangeInput,
  voiceChangeInput,
} from "./assistant-actions.js";
import {
  audioClip,
  audioExtension,
  clinicalText,
  summaryImage,
  visitAudio,
  visitsCSV,
} from "./visit-files.js";
import {
  assistantUploadLimit,
  prepareAssistantUploads,
} from "./assistant-uploads.js";

export const app = express();
const prod = process.env.NODE_ENV === "production";
const root = fileURLToPath(new URL("../", import.meta.url));
const patientId = (req) => uuid.parse(req.params.patientId);
const visitId = (req) => uuid.parse(req.params.visitId);
const throttle = (windowMs, limit) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Muitas tentativas. Aguarde e tente novamente." },
  });

if (prod) app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(
  helmet({
    strictTransportSecurity: prod,
    contentSecurityPolicy: {
      directives: {
        "media-src": ["'self'", "blob:"],
        "style-src-attr": ["'unsafe-inline'"],
        "upgrade-insecure-requests": prod ? [] : null,
      },
    },
  }),
);
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const origin = req.get("Origin");
  const host = req.get("Host");
  const expected = process.env.APP_PUBLIC_URL || req.protocol + "://" + host;
  if (
    !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
    ((origin && origin !== expected) ||
      req.get("Sec-Fetch-Site") === "cross-site")
  ) {
    throw httpError(403, "Origem inválida.");
  }
  next();
});
app.use(express.json({ limit: "160kb" }));
app.get("/healthz", async (req, res) => {
  await query("SELECT 1");
  res.json({ status: "ok", version: "0.8.7" });
});
app.get("/api/config", (req, res) =>
  res.json({
    sections,
    roles,
    models,
    intakeQuestions,
  }),
);

const workspaceInput = z.object({
  access: z
    .string()
    .max(1500)
    .regex(/^[A-Za-z0-9_.-]+$/)
    .optional(),
  preferredOrg: uuid.optional(),
  preferredDemo: uuid.optional(),
  privateWorkspace: z.boolean().optional(),
});
app.post("/api/workspace", throttle(60000, 45), async (req, res) =>
  res.json(await openWorkspace(req, res, workspaceInput.parse(req.body ?? {}))),
);

app.get("/api/orgs/:orgId/sync", account, organization, async (req, res) => {
  const { rows: [versions] } = await query(
    "SELECT patients,visits,settings FROM geminios.workspace_versions WHERE org_id=$1",
    [req.org.id],
  );
  res.json({
    ...(versions ?? { patients: "0", visits: "0", settings: "0" }),
    name: req.org.name,
  });
});

const org = express.Router({ mergeParams: true });
app.use("/api/orgs/:orgId", account, organization, async (req, res, next) => {
  if (req.user.demo) {
    await withDemoAI(req.org);
    if (req.method === "GET" && ["/overview", "/patients", "/visits"].includes(req.path))
      await seedDemoData(req.org.id, req.user.id).catch(() => {
        console.warn("A cópia dos dados de demonstração será tentada novamente.");
      });
  }
  next();
}, org);
org.get("/overview", async (req, res) => res.json(await overview(req.org)));
const pageInput = z.object({
  q: opt(120),
  cursor: z.string().max(4096).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
org.get("/patients", async (req, res) =>
  res.json(await patientPage(req.org.id, pageInput.parse(req.query))),
);
org.get("/patient-fields", async (req, res) =>
  res.json(await fieldsFor(req.org.id)),
);
org.post("/patient-fields", (req, res, next) => {
  if (req.org.publicDemo) return next();
  return owner(req, res, next);
}, throttle(60000, 20), async (req, res) => {
  const field = z
    .object({ label: string(80), prompt: string(240) })
    .parse(req.body);
  const result = await transaction(async (q) => {
    await q("SELECT id FROM geminios.organizations WHERE id=$1 FOR UPDATE", [
      req.org.id,
    ]);
    const {
      rows: [{ count }],
    } = await q(
      "SELECT count(*)::int count FROM geminios.patient_fields WHERE org_id=$1",
      [req.org.id],
    );
    if (count >= 50)
      throw httpError(422, "O espaço já tem 50 campos personalizados.");
    const {
      rows: [item],
    } = await q(
      "INSERT INTO geminios.patient_fields VALUES($1,$2,$3,$4) ON CONFLICT(org_id,label) DO NOTHING RETURNING id,label,prompt",
      [randomUUID(), req.org.id, field.label, field.prompt],
    );
    if (!item) throw httpError(409, "Já existe um campo com esse nome.");
    return item;
  });
  res.status(201).json(result);
});

org.get("/patients/:patientId", async (req, res) => {
  const record = await detailedPatient(req.org.id, patientId(req));
  res.json({
    patient: record,
    visits: await listVisits(req.org.id, {
      patientId: record.id,
      ...pageInput.parse(req.query),
    }),
  });
});
const writeThrottle = throttle(60000, 40);
org.post("/patients", writeThrottle, async (req, res) =>
  res
    .status(201)
    .json(await savePatient(req.org.id, patientInput.parse(req.body))),
);
org.patch("/patients/:patientId", writeThrottle, async (req, res) =>
  res.json(
    await savePatient(req.org.id, patientPatch(req.body), patientId(req)),
  ),
);

org.get("/settings", async (req, res) => {
  res.json({
    name: req.org.name,
    kind: req.org.kind,
    role: req.org.role,
    details: req.org.details,
    aiModel: req.org.ai_model,
    aiConnected: hasAI(req.org),
    demo: req.user.demo,
    publicDemo: req.org.publicDemo,
    demoAssistant: Boolean(req.org.demoAI),
    customKey: Boolean(req.org.ai_key),
  });
});
org.post("/settings/publish-demo-data", owner, writeThrottle, async (req, res) => {
  if (req.user.demo || req.org.id !== process.env.DEMO_OPENAI_SOURCE_WORKSPACE)
    throw httpError(403, "Este espaço não foi designado para publicar dados de demonstração.");
  res.json(await publishDemoData(req.org.id));
});
org.post("/settings/access-link", writeThrottle, async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ access: await workspaceLink(req, req.org.id) });
});
org.patch("/settings", owner, async (req, res) => {
  const data = orgInput.partial().parse(req.body);
  await query(
    "UPDATE geminios.organizations SET name=COALESCE($2,name),kind=COALESCE($3,kind),details=details || $4::jsonb WHERE id=$1",
    [req.org.id, data.name ?? null, data.kind ?? null, data.details ?? {}],
  );
  res.json({ ok: true });
});
org.post("/settings/ai/check", owner, throttle(60000, 8), async (req, res) => {
  await verifyKey(keyFor(req.org), req.org.ai_model);
  res.json({ ok: true });
});
org.put("/settings/ai", owner, throttle(60000, 10), async (req, res) => {
  const data = z
    .object({
      key: z.string().trim().min(12).max(500).optional(),
      model: z.enum(models),
      remove: z.boolean().optional(),
    })
    .parse(req.body);
  if (data.key) await verifyKey(data.key, data.model);
  const { rows: [{ ai_key: key }] } = await query(
    `UPDATE geminios.organizations
     SET ai_key=CASE WHEN $2::text IS NOT NULL THEN $2 WHEN $3 THEN NULL ELSE ai_key END,ai_model=$4
     WHERE id=$1 RETURNING ai_key`,
    [req.org.id, data.key ? seal(data.key) : null, Boolean(data.remove), data.model],
  );
  const current = { ...req.org, ai_key: key };
  if (req.user.demo) await withDemoAI(current);
  res.json({ aiConnected: hasAI(current), customKey: Boolean(key) });
});
const mimeAliases = {
  "audio/webm": "audio/webm",
  "video/webm": "audio/webm",
  "audio/mp4": "audio/mp4",
  "video/mp4": "audio/mp4",
  "audio/x-m4a": "audio/m4a",
  "audio/m4a": "audio/m4a",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/wav": "audio/wav",
  "audio/ogg": "audio/ogg",
  "application/ogg": "audio/ogg",
  "audio/mpeg": "audio/mpeg",
  "audio/mp3": "audio/mpeg",
  "audio/flac": "audio/flac",
  "audio/x-flac": "audio/flac",
};
function validateAudio(file) {
  const mime = mimeAliases[file.mimetype];
  const data = file.buffer;
  const prefix = data.subarray(0, 4).toString();
  const signature = {
    "audio/webm": () =>
      data.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
    "audio/wav": () =>
      prefix === "RIFF" && data.subarray(8, 12).toString() === "WAVE",
    "audio/ogg": () => prefix === "OggS",
    "audio/mp4": () => data.subarray(4, 8).toString() === "ftyp",
    "audio/m4a": () => data.subarray(4, 8).toString() === "ftyp",
    "audio/mpeg": () =>
      prefix.startsWith("ID3") || (data[0] === 255 && (data[1] & 224) === 224),
    "audio/flac": () => prefix === "fLaC",
  };
  if (!mime || !signature[mime]())
    throw httpError(
      422,
      "Envie um áudio WebM, M4A, MP3, WAV, OGG ou FLAC válido.",
    );
  return { mime, buffer: data };
}
const upload = multer({
  limits: {
    fileSize: 24 * 1024 * 1024,
    files: 4,
    fields: 6,
    fieldSize: 140000,
    parts: 11,
  },
});
const visitInput = z.object({
  patientId: uuid,
  title: string(),
  mode: z.enum(modes),
  consent: z.literal("yes"),
  duration: z.coerce.number().min(0).max(14400).default(0),
  transcript: z.string().trim().max(120000).default(""),
  bookmarks: z.preprocess((value) => {
    if (typeof value !== "string") return value;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }, z.array(z.number().int().min(0).max(14400)).max(40).default([])),
});
org.get("/visits", async (req, res) => {
  const filters = pageInput
    .extend({
      patientId: uuid.optional(),
      status: z
        .enum(["draft", "approved", "queued", "processing", "failed"])
        .optional(),
    })
    .parse(req.query);
  if (filters.patientId) await patient(req.org.id, filters.patientId);
  res.json(await listVisits(req.org.id, filters));
});
const voiceFields = {
  clinicianVoice: "profissional",
  patientVoice: "paciente",
  companionVoice: "acompanhante",
};
const uploadVisit = upload.fields(
  ["audio", ...Object.keys(voiceFields)].map((name) => ({ name, maxCount: 1 })),
);
org.post("/visits", writeThrottle, uploadVisit, async (req, res) => {
  const data = visitInput.parse(req.body);
  const file = req.files?.audio?.[0];
  const usesAudio = ["diarized", "economy"].includes(data.mode);
  if (data.bookmarks.some((second) => !usesAudio || second > data.duration))
    throw httpError(422, "As marcas devem estar dentro da gravação.");
  data.bookmarks = [...new Set(data.bookmarks)].sort((a, b) => a - b);
  if (usesAudio && !file)
    throw httpError(422, "Grave a consulta ou selecione um arquivo de áudio.");
  if (!usesAudio && file)
    throw httpError(
      422,
      "Selecione a transcrição por áudio para anexar um arquivo.",
    );
  const references = Object.entries(voiceFields).flatMap(([field, role]) => {
    const sample = req.files?.[field]?.[0];
    if (!sample) return [];
    if (data.mode !== "diarized")
      throw httpError(422, "Amostras de voz exigem a identificação de vozes.");
    if (sample.size > 2 * 1024 * 1024)
      throw httpError(413, "Cada amostra de voz deve ter até 2 MB.");
    return [{ role, ...validateAudio(sample) }];
  });
  res
    .status(201)
    .json(
      await createVisit(
        req.org,
        req.user,
        data,
        file && validateAudio(file),
        references,
      ),
    );
});
org.post("/demo", throttle(60000, 8), async (req, res) => {
  if (req.user.demo) {
    const featured = await featuredDemoVisit(req.org, req.user);
    if (featured) return res.status(201).json(featured);
  }
  const { items: list } = await patientPage(req.org.id, {
    q: "Laura Campos",
    limit: 20,
  });
  const record =
    list.find(
      (item) =>
        item.name === "Laura Campos" &&
        item.notes === "Paciente fictícia da demonstração.",
    ) ??
    (await savePatient(
      req.org.id,
      patientInput.parse({
        name: "Laura Campos",
        birthDate: "1989-04-12",
        notes: "Paciente fictícia da demonstração.",
      }),
    ));
  const last = (
    await listVisits(req.org.id, { patientId: record.id, limit: 50 })
  ).items.find((item) => item.mode === "demo");
  res.status(201).json(
    last ??
      (await createVisit(req.org, req.user, {
        patientId: record.id,
        title: "Consulta demonstrativa",
        mode: "demo",
      })),
  );
});
org.get("/visits/:visitId", async (req, res) =>
  res.json(await visit(req.org.id, visitId(req))),
);
org.delete("/visits/:visitId", writeThrottle, async (req, res) => {
  const { rowCount } = await query(
    "DELETE FROM geminios.visits WHERE org_id=$1 AND id=$2",
    [req.org.id, visitId(req)],
  );
  if (!rowCount) throw httpError(404, "Consulta não encontrada.");
  res.json({ ok: true });
});
org.post("/visits/:visitId/retry", writeThrottle, async (req, res) =>
  res.json(
    await retryVisit(
      req.org,
      visitId(req),
      z
        .object({ withoutVoiceSamples: z.boolean().optional() })
        .parse(req.body ?? {}).withoutVoiceSamples,
    ),
  ),
);
org.post("/visits/:visitId/redraw", writeThrottle, async (req, res) => {
  const { revision } = z.object({ revision: z.number().int().nonnegative() }).parse(req.body);
  res.json(await redrawVisit(req.org, visitId(req), revision));
});
const speakerInput = z.object({
  speakers: z.record(z.string().max(100), z.enum(roles)),
  speakerOverrides: speakerOverridesInput,
  revision: z.number().int().nonnegative(),
});
const reviewInput = speakerInput.extend({
  speakerOverrides: speakerOverridesInput.optional(),
  excludedSegments: z
    .array(z.number().int().nonnegative())
    .max(12000)
    .optional(),
  note: noteSchema,
  intake: z.array(intakeEntry).max(20).optional(),
  skipCustom: z.array(uuid).max(50).optional(),
});
org.patch("/visits/:visitId/speakers", writeThrottle, async (req, res) =>
  res.json(
    await correctApprovedSpeakers(
      req.org,
      visitId(req),
      speakerInput.parse(req.body),
    ),
  ),
);
org.patch("/visits/:visitId/review", async (req, res) =>
  res.json(
    await saveReview(
      req.org,
      visitId(req),
      req.user,
      reviewInput.parse(req.body),
      false,
    ),
  ),
);
org.post("/visits/:visitId/approve", async (req, res) =>
  res.json(
    await saveReview(
      req.org,
      visitId(req),
      req.user,
      reviewInput.parse(req.body),
      true,
    ),
  ),
);
org.post("/visits/:visitId/approve-saved", writeThrottle, async (req, res) => {
  res.json(
    await approveSaved(
      req.org,
      req.user,
      visitId(req),
      approveSavedInput.parse(req.body),
    ),
  );
});
org.patch("/visits/:visitId/note-section", writeThrottle, async (req, res) => {
  res.json(
    await changeNote(
      req.org,
      req.user,
      visitId(req),
      noteChangeInput.parse(req.body),
    ),
  );
});
org.patch(
  "/visits/:visitId/speaker-segment",
  writeThrottle,
  async (req, res) => {
    res.json(
      await changeVoice(
        req.org,
        req.user,
        visitId(req),
        voiceChangeInput.parse(req.body),
      ),
    );
  },
);

const downloadThrottle = throttle(60000, 60);
function sendVisitFile(res, mime, filename, data, inline = false) {
  res
    .set({
      "Content-Type": mime,
      "Content-Disposition":
        (inline ? "inline" : "attachment") + '; filename="' + filename + '"',
      "Cache-Control": "private, no-store",
    })
    .send(data);
}
org.get(
  "/visits/:visitId/files/:format",
  downloadThrottle,
  async (req, res) => {
    const format = z
      .enum(["imagem", "recorte", "transcricao"])
      .parse(req.params.format);
    const record = await visit(req.org.id, visitId(req));
    const inline = req.query.download !== "1";
    if (format === "imagem")
      return sendVisitFile(
        res,
        "image/png",
        "resumo-" + record.id + ".png",
        await summaryImage(record),
        inline,
      );
    if (format === "transcricao")
      return sendVisitFile(
        res,
        "text/plain; charset=utf-8",
        "transcricao-" + record.id + ".txt",
        clinicalText(record),
        inline,
      );
    const interval = z
      .object({ inicio: z.coerce.number(), fim: z.coerce.number() })
      .parse(req.query);
    sendVisitFile(
      res,
      "audio/wav",
      "recorte-" + record.id + ".wav",
      await audioClip(record, interval),
      inline,
    );
  },
);
org.get("/visit-history.csv", downloadThrottle, async (req, res) => {
  const filters = historyExportInput
    .extend({ somenteMinhas: z.enum(["true", "false"]).optional() })
    .parse(req.query);
  if (filters.patientId) await patient(req.org.id, filters.patientId);
  const { items } = await listVisits(req.org.id, {
    ...filters,
    createdBy: filters.somenteMinhas === "true" ? req.user.id : undefined,
    limit: 100,
  });
  sendVisitFile(
    res,
    "text/csv; charset=utf-8",
    "consultas-geminesis.csv",
    visitsCSV(items),
  );
});
org.get("/visits/:visitId/pdf", async (req, res) => {
  const id = visitId(req);
  const data = await downloadPDF(req.org, req.user, id);
  const disposition = req.query.view === "inline" ? "inline" : "attachment";
  res
    .set({
      "Content-Type": "application/pdf",
      "Content-Length": String(data.length),
      "Content-Disposition": `${disposition}; filename="anamnese-${id}.pdf"`,
      "Cache-Control": "private, no-store",
    })
    .end(data);
});
org.get("/visits/:visitId/audio", async (req, res) => {
  const id = visitId(req);
  const record = await visit(req.org.id, id);
  const file = await visitAudio(record);
  const size = file.data.length;
  res.set({ "Content-Type": file.mime, "Accept-Ranges": "bytes" });
  if (req.query.download === "1")
    res.set(
      "Content-Disposition",
      'attachment; filename="audio-' +
        id +
        "." +
        audioExtension(file.mime) +
        '"',
    );
  const range = req.get("Range");
  if (!range) return res.set("Content-Length", String(size)).end(file.data);
  const match = range.match(/^bytes=(\d*)-(\d*)$/);
  const start = match?.[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match?.[2]));
  const end =
    match?.[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (
    !match ||
    (!match[1] && !match[2]) ||
    !Number.isSafeInteger(start) ||
    start >= size ||
    start > end
  ) {
    return res
      .status(416)
      .set("Content-Range", "bytes */" + size)
      .end();
  }
  res
    .status(206)
    .set({
      "Content-Range": "bytes " + start + "-" + end + "/" + size,
      "Content-Length": String(end - start + 1),
    })
    .end(file.data.subarray(start, end + 1));
});
org.post(
  "/chat/audio",
  throttle(60000, 12),
  multer({
    limits: { fileSize: 5 * 1024 * 1024, files: 1, fields: 1, fieldSize: 100 },
  }).single("audio"),
  async (req, res) => {
    if (!req.file) throw httpError(422, "Envie uma gravação.");
    const file = validateAudio(req.file);
    const audio = prepareChatAudio({ mime: file.mime, data: file.buffer });
    const selected = z.object({ patientId: uuid.optional() }).parse(req.body);
    const controller = new AbortController();
    const disconnect = () => {
      if (!res.writableEnded) controller.abort();
    };
    res.once("close", disconnect);
    try {
      const name = selected.patientId
        ? (await patient(req.org.id, selected.patientId)).name
        : undefined;
      const text = await transcribeQuestion(
        req.org,
        audio,
        name,
        controller.signal,
      );
      if (!controller.signal.aborted) res.json({ text });
    } catch (error) {
      if (!controller.signal.aborted) throw error;
    } finally {
      res.off("close", disconnect);
    }
  },
);
const threadOwner = (req) => [
  req.org.id,
  req.user.id,
  uuid.parse(req.params.threadId),
];
org.get("/chat-threads", async (req, res) =>
  res.json(
    await threadList(req.org.id, req.user.id, pageInput.parse(req.query)),
  ),
);
org.post("/chat-threads", writeThrottle, async (req, res) => {
  const {
    id,
    title,
    patientId: subject,
  } = z
    .object({ id: uuid, title: string(90), patientId: uuid.optional() })
    .parse(req.body);
  const person = subject ? await patient(req.org.id, subject) : undefined;
  res.status(201).json(
    await startThread(req.org.id, req.user.id, {
      id,
      title,
      patient: person,
    }),
  );
});
org.get("/chat-threads/:threadId", async (req, res) => {
  const { before } = z
    .object({
      before: z
        .string()
        .regex(/^\d{1,18}$/)
        .optional(),
    })
    .parse(req.query);
  res.json(await showThread(threadOwner(req), before));
});
org.patch("/chat-threads/:threadId", writeThrottle, async (req, res) => {
  const { title } = z.object({ title: string(90) }).parse(req.body);
  res.json(await renameThread(threadOwner(req), title));
});
org.delete("/chat-threads/:threadId", writeThrottle, async (req, res) => {
  await deleteThread(threadOwner(req));
  res.json({ ok: true });
});
const outcomeInput = z.object({
  answer: string(600),
  sources: z
    .array(
      z.object({
        kind: string(60),
        excerpt: string(300),
        target: z
          .string()
          .max(250)
          .regex(
            /^\/(?:pacientes|consultas|configuracoes)(?:$|\/[A-Za-z0-9-]+$)/,
          ),
        visitId: uuid.optional(),
        patientId: uuid.optional(),
      }),
    )
    .max(1)
    .default([]),
  attachments: z
    .array(
      z.object({
        type: z.enum(["pdf", "image", "audio", "text", "csv"]),
        title: string(100),
        description: z.string().max(250).optional(),
        path: z
          .string()
          .max(500)
          .regex(
            /^\/visits\/[0-9a-f-]{36}\/(?:pdf|audio|files\/(?:imagem|transcricao))$/i,
          ),
        visitId: uuid,
        patientId: uuid.optional(),
        patientName: z.string().max(160).nullish(),
      }),
    )
    .max(4)
    .default([]),
});
org.patch(
  "/chat-threads/:threadId/turns/:turnId",
  writeThrottle,
  async (req, res) => {
    await saveOutcome(
      threadOwner(req),
      uuid.parse(req.params.turnId),
      outcomeInput.parse(req.body),
    );
    res.json({ ok: true });
  },
);

const chatUpload = multer({
  limits: {
    files: 3,
    fileSize: assistantUploadLimit,
    fields: 1,
    fieldSize: 120000,
    parts: 6,
  },
}).array("attachments", 3);
const chatInput = z.object({
  threadId: uuid.optional(),
  requestId: uuid.optional(),
  question: string(1200),
  page: z.string().max(250).optional(),
  patientId: uuid.optional(),
  history: z
    .array(
      z.object({
        question: string(1200),
        answer: z.string().max(4000).optional(),
        references: z
          .array(
            z.object({
              patientId: uuid.optional(),
              visitId: uuid.optional(),
              segmentId: z.number().int().nonnegative().optional(),
            }),
          )
          .max(8)
          .optional(),
      }),
    )
    .max(6)
    .default([]),
});
org.post("/chat", throttle(60000, 18), chatUpload, async (req, res) => {
  const files = req.files ?? [];
  let body = req.body;
  if (req.is("multipart/form-data")) {
    try {
      body = JSON.parse(body.payload);
    } catch {
      throw httpError(422, "Não foi possível ler a mensagem com anexos.");
    }
  }
  const input = chatInput.parse(body);
  if (files.length && !hasAI(req.org))
    throw httpError(
      409,
      "Conecte a OpenAI em Configurações para analisar os anexos.",
    );
  if (input.threadId && !input.requestId)
    throw httpError(422, "Informe o identificador da mensagem.");
  const owner = input.threadId
    ? [req.org.id, req.user.id, input.threadId]
    : null;
  const controller = new AbortController();
  const close = () => {
    if (!owner && !res.writableEnded) controller.abort();
  };
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(165000),
  ]);
  res.once("close", close);
  let claimed = false;
  try {
    if (owner) {
      const turn = await beginTurn(owner, input.requestId, input.question);
      if (turn.saved)
        return res.json({ ...turn.saved, turnId: input.requestId });
      claimed = true;
      input.history = turn.history;
      input.patientId = turn.thread.patientId ?? undefined;
    }
    const uploads = await prepareAssistantUploads(
      req.org,
      files,
      validateAudio,
      signal,
    );
    const { attachmentContext, ...result } = await ask(req.org, req.user, {
      ...input,
      uploads,
      signal,
    });
    if (owner) {
      await finishTurn(owner, input.requestId, {
        question: input.question,
        reply: result,
        uploaded: uploads.map(({ name }, index) => ({
          name,
          size: files[index].size,
          lastModified: 0,
        })),
        attachmentContext: [
          attachmentContext,
          ...uploads.map(({ name, part }) =>
            part.type === "input_text" ? part.text.slice(0, 2500) : name,
          ),
        ]
          .filter(Boolean)
          .join("\n")
          .slice(0, 6000),
      });
      claimed = false;
    }
    if (!res.destroyed && !controller.signal.aborted)
      res.json({ ...result, ...(owner ? { turnId: input.requestId } : {}) });
  } catch (error) {
    if (!res.destroyed && !controller.signal.aborted) throw error;
  } finally {
    res.off("close", close);
    if (claimed) await releaseTurn(owner, input.requestId);
  }
});

app.use("/api", (req, res) =>
  res.status(404).json({ error: "Recurso não encontrado." }),
);
app.use(express.static(join(root, "dist"), { index: false, maxAge: "1h" }));
app.get(/.*/, (req, res) => res.sendFile(join(root, "dist", "index.html")));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error instanceof z.ZodError) {
    return res.status(422).json({
      error: "Confira os campos informados.",
      fields: error.issues.map((issue) => issue.path.join(".")),
    });
  }
  if (error instanceof multer.MulterError)
    return res.status(413).json({
      error: req.path.endsWith("/chat")
        ? "Envie até três anexos de no máximo 5 MB cada."
        : req.path.endsWith("/chat/audio")
          ? "A gravação excede 5 MB ou o envio não é válido. Grave uma pergunta mais curta."
          : "O anexo excede o limite de 24 MB ou o formato do envio é inválido.",
    });
  if (error.status) {
    if (error.details)
      console.warn("Falha na operação Twenty", req.method, error.status);
    return res.status(error.status).json({ error: error.message });
  }
  console.error("Falha interna:", error.code ?? error.name);
  if (!prod) console.error(error);
  res.status(500).json({ error: "A operação não pôde ser concluída." });
});

if (import.meta.main) {
  await initialize();
  const stop = startWorker();
  const cleanup = setInterval(
    () =>
      Promise.all([
        query("DELETE FROM geminios.sessions WHERE expires_at <= now()"),
        query(
          "DELETE FROM geminios.redeemed_workspace_links WHERE expires_at <= now()",
        ),
      ]).catch(() => {}),
    60 * 60_000,
  );
  cleanup.unref();
  const server = app.listen(Number(process.env.PORT || 3000), "0.0.0.0", () =>
    console.info("Geminesis pronto."),
  );
  for (const event of ["SIGINT", "SIGTERM"])
    process.once(event, () => {
      server.close(() => stop().finally(() => process.exit()));
    });
}
