import express from "express";
import helmet from "helmet";
import multer from "multer";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { addOrg, initialize, query, transaction } from "./db.js";
import {
  account,
  clearSession,
  hash,
  httpError,
  organization,
  owner,
  passwordHash,
  safeEqual,
  seal,
  setSession,
  token,
} from "./security.js";
import { patientPage, patient } from "./crm.js";
import {
  detailedPatient,
  fieldsFor,
  profileLabels,
  savePatient,
} from "./patient-details.js";
import { recover, recoveryAvailable, updatePassword } from "./passwords.js";
import { hasAI, verifyKey, keyFor, transcribe } from "./ai.js";
import {
  createVisit,
  downloadPDF,
  listVisits,
  overview,
  retryVisit,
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
} from "./clinical.js";
import { ask } from "./chat.js";

const app = express();
const prod = process.env.NODE_ENV === "production";
const root = fileURLToPath(new URL("../", import.meta.url));
const uuid = z.uuid();
const string = (max = 160) => z.string().trim().min(1).max(max);
const opt = (max) => z.string().trim().max(max).default("");
const email = z.string().trim().toLowerCase().pipe(z.email().max(200));
const orgDetails = z
  .object({
    legalName: opt(180),
    specialty: opt(100),
    taxId: opt(30),
    phone: opt(50),
    email: opt(200),
    address: opt(240),
    city: opt(100),
    region: opt(70),
  })
  .partial();
const orgInput = z.object({
  name: string(),
  kind: z.enum([
    "clinic",
    "office",
    "hospital",
    "independent",
    "laboratory",
    "telehealth",
    "other",
  ]),
  details: orgDetails.optional(),
});
const patientInput = z.object({
  name: string(),
  birthDate: z.union([z.iso.date(), z.literal("")]).default(""),
  email: z.union([email, z.literal("")]).default(""),
  phone: opt(50),
  notes: opt(2000),
  details: z
    .object(
      Object.fromEntries(
        Object.keys(profileLabels).map((name) => [name, opt(300)]),
      ),
    )
    .partial()
    .optional(),
  custom: z.record(uuid, z.string().trim().max(2000)).optional(),
});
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
  res.json({ status: "ok", version: "0.2.0" });
});
app.get("/api/config", (req, res) =>
  res.json({
    sections,
    roles,
    models,
    intakeQuestions,
    recoveryAvailable: recoveryAvailable(),
  }),
);

const authThrottle = throttle(15 * 60000, 30);
const passwordInput = z.string().min(12).max(128);
const credentials = z.object({ email, password: passwordInput });
function checkConfirmation(data) {
  if (data.password !== data.confirmPassword)
    throw httpError(422, "As senhas não conferem.");
}
app.post("/api/auth/recover", authThrottle, async (req, res) => {
  const input = z.object({ email }).parse(req.body);
  if (!recoveryAvailable())
    throw httpError(
      503,
      "A recuperação por e-mail ainda precisa ser configurada.",
    );
  void recover(input.email).catch(() =>
    console.error("Falha na recuperação de senha."),
  );
  res.status(202).json({ ok: true });
});
app.post("/api/auth/reset", authThrottle, async (req, res) => {
  const data = z
    .object({
      code: string(128),
      password: passwordInput,
      confirmPassword: passwordInput,
    })
    .parse(req.body);
  checkConfirmation(data);
  await updatePassword(res, data);
  res.json({ ok: true });
});
app.put("/api/auth/password", account, authThrottle, async (req, res) => {
  const data = z
    .object({
      current: passwordInput,
      password: passwordInput,
      confirmPassword: passwordInput,
    })
    .parse(req.body);
  checkConfirmation(data);
  await updatePassword(res, { ...data, userId: req.user.id });
  res.json({ ok: true });
});
app.post("/api/auth/register", async (req, res) => {
  const data = credentials
    .extend({
      name: string(),
      confirmPassword: passwordInput,
      code: string(128).optional(),
      org: orgInput.optional(),
    })
    .parse(req.body);
  checkConfirmation(data);
  const id = randomUUID();
  const password = await passwordHash(data.password);
  const orgId = await transaction(async (q) => {
    let invited;
    if (data.code) {
      const result = await q(
        `UPDATE geminios.invites SET used_at=now()
        WHERE token_hash=$1 AND expires_at>now() AND used_at IS NULL RETURNING org_id`,
        [hash(data.code)],
      );
      invited = result.rows[0]?.org_id;
      if (!invited)
        throw httpError(403, "Código de acesso inválido ou vencido.");
    }
    if (!invited && !data.org)
      throw httpError(422, "Informe o nome e tipo do primeiro espaço.");
    const created = await q(
      "INSERT INTO geminios.accounts VALUES($1,$2,$3,$4) ON CONFLICT(email) DO NOTHING",
      [id, data.name, data.email, password],
    );
    if (!created.rowCount)
      throw httpError(409, "Já existe uma conta com este e-mail.");
    if (!invited) return addOrg(q, id, data.org);
    await q("INSERT INTO geminios.memberships VALUES($1,$2,'clinician')", [
      invited,
      id,
    ]);
    return invited;
  });
  await setSession(res, id);
  res.status(201).json({ orgId });
});
app.post("/api/auth/login", authThrottle, async (req, res) => {
  const data = credentials.parse(req.body);
  const {
    rows: [user],
  } = await query("SELECT * FROM geminios.accounts WHERE email=$1", [
    data.email,
  ]);
  const stored = user?.password || "0".repeat(32) + ":" + "0".repeat(128);
  if (
    !safeEqual(
      await passwordHash(data.password, stored.split(":")[0]),
      stored,
    ) ||
    !user
  ) {
    throw httpError(401, "E-mail ou senha inválidos.");
  }
  await setSession(res, user.id);
  res.json({ ok: true });
});
app.post("/api/auth/logout", async (req, res) => {
  await clearSession(req, res);
  res.json({ ok: true });
});
app.get("/api/me", account, async (req, res) => {
  const selected = uuid.safeParse(req.query.org);
  const { rows } = await query(
    `SELECT o.id,o.name,o.kind,m.role FROM geminios.organizations o
     JOIN geminios.memberships m ON m.org_id=o.id WHERE m.user_id=$1
     ORDER BY (o.id=$2::uuid) DESC NULLS LAST,o.created_at,o.id LIMIT 1`,
    [req.user.id, selected.success ? selected.data : null],
  );
  res.json({ user: req.user, organization: rows[0] ?? null });
});
app.get("/api/workspaces", account, async (req, res) => {
  const { q, cursor, limit } = pageInput.parse(req.query);
  const after = cursor ? uuid.parse(cursor) : null;
  const { rows } = await query(
    `SELECT o.id,o.name,o.kind,m.role FROM geminios.memberships m
    JOIN geminios.organizations o ON o.id=m.org_id WHERE m.user_id=$1
    AND ($2='' OR strpos(lower(o.name),lower($2))>0) AND ($3::uuid IS NULL OR m.org_id>$3)
    ORDER BY m.org_id LIMIT $4`,
    [req.user.id, q, after, limit + 1],
  );
  const items = rows.slice(0, limit);
  res.json({ items, next: rows.length > limit ? items.at(-1).id : null });
});
app.post("/api/orgs", account, throttle(60000, 12), async (req, res) => {
  const data = orgInput.parse(req.body);
  const id = await transaction((q) => addOrg(q, req.user.id, data));
  res.status(201).json({ id });
});
app.post(
  "/api/org-invitations",
  account,
  throttle(60000, 10),
  async (req, res) => {
    const { code } = z.object({ code: string(128) }).parse(req.body);
    const id = await transaction(async (q) => {
      const {
        rows: [invite],
      } = await q(
        `UPDATE geminios.invites SET used_at=now()
      WHERE token_hash=$1 AND expires_at>now() AND used_at IS NULL RETURNING org_id`,
        [hash(code)],
      );
      if (!invite) throw httpError(403, "Convite inválido ou vencido.");
      const result = await q(
        "INSERT INTO geminios.memberships VALUES($1,$2,'clinician') ON CONFLICT DO NOTHING",
        [invite.org_id, req.user.id],
      );
      if (!result.rowCount)
        throw httpError(409, "Você já participa deste espaço.");
      return invite.org_id;
    });
    res.json({ id });
  },
);

const org = express.Router({ mergeParams: true });
app.use("/api/orgs/:orgId", account, organization, org);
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
org.post("/patient-fields", owner, throttle(60000, 20), async (req, res) => {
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
    await savePatient(req.org.id, patientInput.parse(req.body), patientId(req)),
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
    customKey: Boolean(req.org.ai_key),
  });
});
org.get("/members", async (req, res) => {
  const { q, cursor, limit } = pageInput.parse(req.query);
  const { rows } = await query(
    `SELECT a.name,a.email,m.role FROM geminios.memberships m JOIN geminios.accounts a ON a.id=m.user_id
      WHERE m.org_id=$1 AND ($2='' OR strpos(lower(a.name),lower($2))>0 OR strpos(a.email,lower($2))>0)
      AND ($3::text IS NULL OR a.email>$3) ORDER BY a.email LIMIT $4`,
    [req.org.id, q, cursor ?? null, limit + 1],
  );
  const items = rows.slice(0, limit);
  res.json({ items, next: rows.length > limit ? items.at(-1).email : null });
});
org.patch("/settings", owner, async (req, res) => {
  const data = orgInput.parse(req.body);
  await query(
    "UPDATE geminios.organizations SET name=$2,kind=$3,details=details || $4::jsonb WHERE id=$1",
    [req.org.id, data.name, data.kind, data.details ?? {}],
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
  const key = data.key ? seal(data.key) : data.remove ? null : req.org.ai_key;
  await query(
    "UPDATE geminios.organizations SET ai_key=$2,ai_model=$3 WHERE id=$1",
    [req.org.id, key, data.model],
  );
  res.json({
    aiConnected: Boolean(key || process.env.OPENAI_API_KEY),
    customKey: Boolean(key),
  });
});
org.post("/invites", owner, throttle(60000, 12), async (req, res) => {
  const code = token();
  await query(
    "INSERT INTO geminios.invites(token_hash,org_id,expires_at) VALUES($1,$2,now()+interval '7 days')",
    [hash(code), req.org.id],
  );
  res.status(201).json({ code });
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
    files: 1,
    fields: 6,
    fieldSize: 140000,
    parts: 8,
  },
});
const visitInput = z.object({
  patientId: uuid,
  title: string(),
  mode: z.enum(modes),
  consent: z.literal("yes"),
  duration: z.coerce.number().min(0).max(14400).default(0),
  transcript: z.string().trim().max(120000).default(""),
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
org.post("/visits", writeThrottle, upload.single("audio"), async (req, res) => {
  const data = visitInput.parse(req.body);
  const usesAudio = ["diarized", "economy"].includes(data.mode);
  if (usesAudio && !req.file)
    throw httpError(422, "Grave a consulta ou selecione um arquivo de áudio.");
  if (!usesAudio && req.file)
    throw httpError(
      422,
      "Selecione a transcrição por áudio para anexar um arquivo.",
    );
  res
    .status(201)
    .json(
      await createVisit(
        req.org,
        req.user,
        data,
        req.file && validateAudio(req.file),
      ),
    );
});
org.post("/demo", throttle(60000, 8), async (req, res) => {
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
org.post("/visits/:visitId/retry", writeThrottle, async (req, res) =>
  res.json(await retryVisit(req.org, visitId(req))),
);
const reviewInput = z.object({
  note: noteSchema,
  intake: z.array(intakeEntry).max(20).optional(),
  skipCustom: z.array(uuid).max(50).optional(),
  speakers: z.record(z.string().max(100), z.enum(roles)),
  revision: z.number().int().nonnegative(),
});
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
org.get("/visits/:visitId/pdf", async (req, res) => {
  const id = visitId(req);
  const data = await downloadPDF(req.org, req.user, id);
  const disposition = req.query.view === "inline" ? "inline" : "attachment";
  res.set({
    "Content-Type": "application/pdf",
    "Content-Length": String(data.length),
    "Content-Disposition": `${disposition}; filename="anamnese-${id}.pdf"`,
    "Cache-Control": "private, no-store",
  }).end(data);
});
org.get("/visits/:visitId/audio", async (req, res) => {
  const id = visitId(req);
  const record = await visit(req.org.id, id);
  if (!record.hasAudio) throw httpError(404, "Esta consulta não tem áudio.");
  if (record.mode === "demo")
    return res.sendFile(join(root, "server", "demo-audio.wav"));
  const {
    rows: [file],
  } = await query("SELECT mime,data FROM geminios.audio WHERE visit_id=$1", [
    id,
  ]);
  const size = file.data.length;
  res.set({ "Content-Type": file.mime, "Accept-Ranges": "bytes" });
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
  multer({ limits: { fileSize: 5 * 1024 * 1024, files: 1 } }).single("audio"),
  async (req, res) => {
    if (!req.file) throw httpError(422, "Envie uma gravação.");
    const file = validateAudio(req.file);
    const transcript = await transcribe(
      req.org,
      { mime: file.mime, data: file.buffer },
      "economy",
    );
    res.json({
      text: transcript
        .map(({ text }) => text)
        .join(" ")
        .slice(0, 1200),
    });
  },
);
org.post("/chat", throttle(60000, 18), async (req, res) => {
  const input = z
    .object({
      question: string(1200),
      patientId: uuid.optional(),
      history: z
        .array(z.object({ question: string(1200) }))
        .max(6)
        .default([]),
    })
    .parse(req.body);
  res.json(await ask(req.org, input));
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
      error:
        "O anexo excede o limite de 24 MB ou o formato do envio é inválido.",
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

await initialize();
const stop = startWorker();
const cleanup = setInterval(
  () =>
    Promise.all([
      query("DELETE FROM geminios.sessions WHERE expires_at <= now()"),
      query("DELETE FROM geminios.password_resets WHERE expires_at<=now()"),
    ]).catch(() => {}),
  60 * 60_000,
);
cleanup.unref();
const server = app.listen(Number(process.env.PORT || 3000), "0.0.0.0", () =>
  console.info("Gêminios pronto."),
);
for (const event of ["SIGINT", "SIGTERM"])
  process.once(event, () => {
    server.close(() => stop().finally(() => process.exit()));
  });
