import { randomUUID } from "node:crypto";
import { db, query, transaction } from "./db.js";
import {
  demoNote,
  demoSegments,
  demoSpeakers,
  emptyCaptured,
  manualSegments,
  sourcesFor,
  clinicalSegments,
  transcriptSources,
  intakeQuestions,
} from "./clinical.js";
import { draft, embed, hasAI, transcribe } from "./ai.js";
import { withDemoAI } from "./demo-assistant.js";
import { patient, patientPage } from "./crm.js";
import { detailedPatient } from "./patient-details.js";
import { httpError } from "./security.js";
import { renderPDF } from "./pdf.js";

export const summaryColumns =
  'v.id,v.patient_id AS "patientId",v.title,v.created_at AS "createdAt",v.status,v.mode,v.duration,v.approved_at AS "approvedAt"';

export async function listVisits(
  orgId,
  { patientId, status, q, cursor, limit = 20, from, to, createdBy } = {},
) {
  let boundary = [];
  if (cursor) {
    try {
      boundary = JSON.parse(Buffer.from(cursor, "base64url").toString());
      if (
        !Array.isArray(boundary) ||
        !Number.isFinite(Date.parse(boundary[0])) ||
        !/^[a-f0-9-]{36}$/i.test(boundary[1] ?? "")
      )
        throw new Error();
    } catch {
      throw httpError(422, "Página inválida.");
    }
  }
  const values = [orgId];
  const conditions = ["v.org_id=$1"];
  const bind = (value) => "$" + values.push(value);
  if (patientId) conditions.push("v.patient_id=" + bind(patientId));
  if (status) conditions.push("v.status=" + bind(status));
  if (createdBy) conditions.push("v.created_by=" + bind(createdBy));
  conditions.push(...visitPeriod(from, to, bind));
  if (q) {
    const term = bind("%" + q.replace(/[\\%_]/g, "\\$&") + "%");
    conditions.push(`(v.title ILIKE ${term} OR v.patient_name ILIKE ${term})`);
  }
  if (boundary.length)
    conditions.push(
      `(v.created_at,v.id)<(${bind(boundary[0])}::timestamptz,${bind(boundary[1])}::uuid)`,
    );
  const { rows } = await query(
    `SELECT ${summaryColumns},v.patient_name AS "patientName",v.created_at::text AS boundary
     FROM geminios.visits v WHERE ${conditions.join(" AND ")}
     ORDER BY v.created_at DESC,v.id DESC LIMIT ${bind(limit + 1)}`,
    values,
  );
  const next = rows.length > limit;
  const items = rows.slice(0, limit);
  const missing = [
    ...new Set(
      items.filter((item) => !item.patientName).map((item) => item.patientId),
    ),
  ];
  const names = missing.length
    ? new Map(
        (
          await patientPage(orgId, { ids: missing, limit: missing.length })
        ).items.map((record) => [record.id, record.name]),
      )
    : new Map();
  return {
    items: items.map(({ boundary, ...item }) => ({
      ...item,
      patientName:
        item.patientName ||
        names.get(item.patientId) ||
        "Paciente indisponível",
    })),
    next: next
      ? Buffer.from(
          JSON.stringify([items.at(-1).boundary, items.at(-1).id]),
        ).toString("base64url")
      : null,
  };
}

function visitPeriod(from, to, bind) {
  if (from && to && from > to)
    throw httpError(422, "A data inicial deve ser anterior à final.");
  return [
    from &&
      `v.created_at >= (${bind(from)}::date::timestamp AT TIME ZONE 'America/Maceio')`,
    to &&
      `v.created_at < ((${bind(to)}::date + 1)::timestamp AT TIME ZONE 'America/Maceio')`,
  ].filter(Boolean);
}

export async function countVisits(
  orgId,
  { patientId, from, to, createdBy } = {},
) {
  const values = [orgId];
  const bind = (value) => "$" + values.push(value);
  const conditions = ["v.org_id=$1", ...visitPeriod(from, to, bind)];
  if (patientId) conditions.push("v.patient_id=" + bind(patientId));
  if (createdBy) conditions.push("v.created_by=" + bind(createdBy));
  const { rows } = await query(
    `SELECT status,count(*)::int AS count FROM geminios.visits v WHERE ${conditions.join(" AND ")} GROUP BY status`,
    values,
  );
  return {
    total: rows.reduce((sum, row) => sum + row.count, 0),
    status: Object.fromEntries(rows.map((row) => [row.status, row.count])),
  };
}

export async function visit(orgId, id, q = query) {
  const {
    rows: [record],
  } = await q(
    `SELECT ${summaryColumns},v.transcript,v.speakers,v.speaker_overrides AS "speakerOverrides",v.excluded_segments AS "excludedSegments",v.note,v.captured,v.intake,v.bookmarks,v.revision,v.patient_name AS "patientName",
    v.error,v.consent_at AS "consentAt",a.name AS reviewer,
    (v.mode='demo' OR EXISTS(SELECT 1 FROM geminios.audio file WHERE file.visit_id=v.id)) AS "hasAudio"
    FROM geminios.visits v LEFT JOIN geminios.accounts a ON a.id=v.approved_by WHERE v.org_id=$1 AND v.id=$2`,
    [orgId, id],
  );
  if (!record) throw httpError(404, "Consulta não encontrada.");
  return record;
}

// The caller holds the visit row lock until the archive has been committed.
async function archivePDF(q, org, id) {
  const record = await visit(org.id, id, q);
  const name =
    record.patientName || (await patient(org.id, record.patientId)).name;
  const data = await renderPDF(record, name, org);
  await q("INSERT INTO geminios.visit_pdfs (visit_id, data) VALUES ($1, $2)", [
    id,
    data,
  ]);
  return data;
}

export function downloadPDF(org, user, id) {
  return transaction(async (q) => {
    const {
      rows: [record],
    } = await q(
      "SELECT status FROM geminios.visits WHERE org_id=$1 AND id=$2 FOR UPDATE",
      [org.id, id],
    );
    if (!record) throw httpError(404, "Consulta não encontrada.");
    if (record.status !== "approved")
      throw httpError(409, "Aprove a anamnese para exportar o PDF.");
    const {
      rows: [file],
    } = await q("SELECT data FROM geminios.visit_pdfs WHERE visit_id=$1", [id]);
    const data = file ? file.data : await archivePDF(q, org, id);
    await q(
      "INSERT INTO geminios.visit_pdf_accesses (visit_id, user_id) VALUES ($1, $2)",
      [id, user.id],
    );
    return data;
  });
}

export async function createVisit(org, user, input, file, references = []) {
  const person = await patient(org.id, input.patientId);
  if (input.mode !== "demo" && !hasAI(org))
    throw httpError(
      409,
      "Configure uma chave OpenAI para processar consultas.",
    );
  const id = randomUUID();
  const demo = input.mode === "demo";
  const manual = input.mode === "manual";
  const transcript = demo
    ? demoSegments
    : manual
      ? manualSegments(input.transcript)
      : null;
  if (manual && !transcript.length)
    throw httpError(422, "Informe uma transcrição com falas da consulta.");
  await transaction(async (q) => {
    await q(
      `INSERT INTO geminios.visits
      (id,org_id,patient_id,title,created_by,consent_at,mode,duration,status,transcript,speakers,note,captured,patient_name,intake,bookmarks)
      VALUES($1,$2,$3,$4,$5,now(),$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [
        id,
        org.id,
        input.patientId,
        input.title,
        user.id,
        input.mode,
        demo ? 33 : input.duration,
        demo ? "draft" : "queued",
        transcript && JSON.stringify(transcript),
        demo ? demoSpeakers : {},
        demo ? demoNote : null,
        demo ? { ...emptyCaptured, name: "Laura Campos" } : null,
        person.name,
        JSON.stringify(
          demo
            ? [
                { id: "reason", text: demoNote.complaint.text, evidence: [1] },
                {
                  id: "onset",
                  text: "A dor começou há três dias.",
                  evidence: [1],
                },
                { id: "drug", text: demoNote.medications.text, evidence: [4] },
                { id: "habits", text: demoNote.habits.text, evidence: [2] },
              ]
            : [],
        ),
        JSON.stringify(input.bookmarks ?? []),
      ],
    );
    if (file)
      await q("INSERT INTO geminios.audio VALUES($1,$2,$3)", [
        id,
        file.mime,
        file.buffer,
      ]);
    for (const { role, mime, buffer } of references)
      await q(
        "INSERT INTO geminios.visit_voice_samples(visit_id,role,mime,data) VALUES($1,$2,$3,$4)",
        [id, role, mime, buffer],
      );
  });
  return visit(org.id, id);
}

function validateSpeakers(transcript, speakers, overrides) {
  const voices = new Set(transcript.map((part) => part.speaker));
  const ids = new Set(transcript.map((part) => String(part.id)));
  if (
    Object.keys(speakers).some((voice) => !voices.has(voice)) ||
    Object.entries(overrides).some(
      ([id, correction]) =>
        !ids.has(id) || (correction.voice && !voices.has(correction.voice)),
    )
  ) {
    throw httpError(
      422,
      "Há falas ou vozes que não pertencem a esta transcrição.",
    );
  }
}

export async function correctApprovedSpeakers(
  org,
  id,
  { speakers, speakerOverrides, revision },
) {
  const record = await visit(org.id, id);
  if (record.status !== "approved" || revision !== record.revision)
    throw httpError(409, "A consulta mudou. Reabra a página para continuar.");
  validateSpeakers(record.transcript, speakers, speakerOverrides);
  const corrected = transcriptSources(
    clinicalSegments(record.transcript, record.excludedSegments),
    speakers,
    speakerOverrides,
  );
  const changed = await transaction(async (q) => {
    const { rowCount } = await q(
      "UPDATE geminios.visits SET speakers=$3,speaker_overrides=$4,revision=revision+1 WHERE org_id=$1 AND id=$2 AND status='approved' AND revision=$5",
      [org.id, id, speakers, speakerOverrides, revision],
    );
    if (!rowCount)
      throw httpError(409, "A consulta mudou. Reabra a página para continuar.");
    const { rows } = await q(
      `INSERT INTO geminios.sources AS existing(visit_id,source_id,kind,body,starts_at)
       SELECT $1,x.id,x.kind,x.body,x.start FROM jsonb_to_recordset($2::jsonb) AS x(id text,kind text,body text,start numeric)
       ON CONFLICT(visit_id,source_id) DO UPDATE SET body=EXCLUDED.body,embedding=NULL
       WHERE existing.body IS DISTINCT FROM EXCLUDED.body
       RETURNING source_id AS id,body`,
      [id, JSON.stringify(corrected)],
    );
    return rows;
  });
  if (changed.length && hasAI(org))
    indexVisit(org, id, changed).catch(() =>
      console.warn("Indexação semântica indisponível; busca textual ativa."),
    );
  return visit(org.id, id);
}

export async function saveReview(
  org,
  id,
  user,
  {
    note,
    speakers,
    revision,
    intake,
    skipCustom,
    speakerOverrides,
    excludedSegments,
  },
  approve,
) {
  const record = await visit(org.id, id);
  if (record.status !== "draft" || revision !== record.revision)
    throw httpError(409, "O rascunho mudou. Reabra a consulta para continuar.");
  if (approve && !Object.values(note).some((section) => section.text))
    throw httpError(422, "Preencha ao menos uma seção para aprovar.");
  const excluded = [...new Set(excludedSegments ?? record.excludedSegments)];
  const allIds = new Set(record.transcript.map((part) => part.id));
  if (excluded.some((id) => !allIds.has(id)))
    throw httpError(422, "O recorte contém trechos inválidos.");
  const ids = new Set(
    clinicalSegments(record.transcript, excluded).map((part) => part.id),
  );
  const overrides = speakerOverrides ?? record.speakerOverrides;
  validateSpeakers(record.transcript, speakers, overrides);
  if (
    Object.values(note).some((entry) =>
      entry.evidence.some((id) => !ids.has(id)),
    )
  )
    throw httpError(422, "A revisão contém referências inválidas.");
  const answers = intake ?? record.intake;
  const allowed = new Set(intakeQuestions.map(([key]) => key));
  if (
    new Set(answers.map((entry) => entry.id)).size !== answers.length ||
    answers.some(
      (entry) =>
        !allowed.has(entry.id) || entry.evidence.some((id) => !ids.has(id)),
    )
  ) {
    throw httpError(422, "O questionário contém referências inválidas.");
  }
  const captured = record.captured?.custom ?? [];
  const skip = skipCustom ?? record.captured?.skippedCustom ?? [];
  if (skip.some((id) => !captured.some((item) => item.id === id)))
    throw httpError(422, "Campo personalizado inválido.");
  const custom = captured.filter((item) => !skip.includes(item.id));
  const sources = approve
    ? sourcesFor(note, record.transcript, speakers, overrides, excluded)
    : [];
  if (approve) {
    for (const entry of answers.filter((item) => item.text)) {
      const [, group, question] = intakeQuestions.find(
        ([key]) => entry.id === key,
      );
      sources.push({
        id: "intake-" + entry.id,
        kind: "Questionário",
        body: group + " / " + question + " — " + entry.text,
        start:
          record.transcript.find((part) => part.id === entry.evidence[0])
            ?.start ?? null,
      });
    }
  }
  await transaction(async (q) => {
    const { rowCount } = await q(
      `UPDATE geminios.visits SET note=$3,speakers=$4,speaker_overrides=$10,excluded_segments=$11,intake=$8,captured=CASE WHEN captured IS NULL THEN NULL ELSE captured || jsonb_build_object('skippedCustom',$9::jsonb) END,revision=revision+1,
      status=CASE WHEN $7 THEN 'approved' ELSE status END, approved_at=CASE WHEN $7 THEN now() ELSE NULL END,
      approved_by=CASE WHEN $7 THEN $6::uuid ELSE NULL END WHERE org_id=$1 AND id=$2 AND status='draft' AND revision=$5`,
      [
        org.id,
        id,
        note,
        speakers,
        revision,
        user.id,
        approve,
        JSON.stringify(answers),
        JSON.stringify(skip),
        overrides,
        JSON.stringify(excluded),
      ],
    );
    if (!rowCount) throw httpError(409, "O rascunho mudou. Reabra a consulta.");
    if (approve) await archivePDF(q, org, id);
    if (approve && custom.length) {
      const values = Object.fromEntries(
        custom.map(({ id, text }) => [id, text]),
      );
      await q(
        `INSERT INTO geminios.patient_details(org_id,patient_id,custom_values)
         SELECT $1,$2,COALESCE(jsonb_object_agg(f.id::text,j.value),'{}') FROM jsonb_each_text($3::jsonb) j
         JOIN geminios.patient_fields f ON f.org_id=$1 AND f.id::text=j.key
         ON CONFLICT(org_id,patient_id) DO UPDATE SET custom_values=EXCLUDED.custom_values ||
         (SELECT COALESCE(jsonb_object_agg(key,value),'{}') FROM jsonb_each_text(geminios.patient_details.custom_values) WHERE value <> '')`,
        [org.id, record.patientId, values],
      );
    }
    if (sources.length)
      await q(
        `INSERT INTO geminios.sources(visit_id,source_id,kind,body,starts_at)
      SELECT $1,x.id,x.kind,x.body,x.start FROM jsonb_to_recordset($2::jsonb) AS x(id text,kind text,body text,start numeric)`,
        [id, JSON.stringify(sources)],
      );
  });
  if (approve && hasAI(org))
    indexVisit(org, id, sources).catch(() =>
      console.warn("Indexação semântica indisponível; busca textual ativa."),
    );
  return visit(org.id, id);
}

async function indexVisit(org, id, sources) {
  for (let offset = 0; offset < sources.length; offset += 48) {
    const batch = sources.slice(offset, offset + 48);
    const vectors = await embed(
      org,
      batch.map((source) => source.body),
    );
    await transaction(async (q) => {
      for (let index = 0; index < batch.length; index++) {
        await q(
          "UPDATE geminios.sources SET embedding=$3 WHERE visit_id=$1 AND source_id=$2 AND body=$4",
          [id, batch[index].id, vectors[index], batch[index].body],
        );
      }
    });
  }
}

export async function retryVisit(org, id, withoutVoiceSamples = false) {
  if (!hasAI(org))
    throw httpError(
      409,
      "Configure uma chave OpenAI para processar consultas.",
    );
  await transaction(async (q) => {
    const { rowCount } = await q(
      `UPDATE geminios.visits SET status='queued',error=NULL,lease=NULL,attempts=0
       WHERE id=$1 AND org_id=$2 AND status='failed'`,
      [id, org.id],
    );
    if (!rowCount)
      throw httpError(
        409,
        "Apenas falhas de processamento podem ser reenviadas.",
      );
    if (withoutVoiceSamples)
      await q("DELETE FROM geminios.visit_voice_samples WHERE visit_id=$1", [
        id,
      ]);
  });
  return visit(org.id, id);
}

export async function redrawVisit(org, id, revision) {
  if (!hasAI(org)) throw httpError(409, "Conecte a OpenAI para refazer o rascunho.");
  const { rowCount } = await query(
    `UPDATE geminios.visits SET status='queued',error=NULL,lease=NULL,attempts=0,revision=revision+1
     WHERE id=$1 AND org_id=$2 AND status='draft' AND revision=$3 AND transcript IS NOT NULL`,
    [id, org.id, revision],
  );
  if (!rowCount) throw httpError(409, "O rascunho mudou. Reabra a consulta para continuar.");
  return visit(org.id, id);
}

async function work() {
  const lease = randomUUID();
  const {
    rows: [job],
  } = await query(
    `UPDATE geminios.visits SET status='processing',lease=$1,
    lease_until=now()+interval '9 minutes', attempts=attempts+1 WHERE id=(
      SELECT id FROM geminios.visits WHERE (status='queued' OR (status='processing' AND lease_until<now()))
      ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1
    ) RETURNING id,org_id,mode,transcript,attempts,patient_id,note IS NOT NULL AS "previousDraft"`,
    [lease],
  );
  if (!job) return;
  try {
    if (job.attempts > 3)
      throw httpError(
        503,
        "O processamento foi interrompido. Use Tentar novamente.",
      );
    const {
      rows: [org],
    } = await query("SELECT * FROM geminios.organizations WHERE id=$1", [
      job.org_id,
    ]);
    await withDemoAI(org);
    let transcript = job.transcript;
    if (!transcript) {
      const {
        rows: [file],
      } = await query(
        "SELECT mime,data FROM geminios.audio WHERE visit_id=$1",
        [job.id],
      );
      if (!file)
        throw httpError(422, "O áudio da consulta não está disponível.");
      const { rows: references } = await query(
        "SELECT role,mime,data FROM geminios.visit_voice_samples WHERE visit_id=$1 ORDER BY role",
        [job.id],
      );
      transcript = await transcribe(org, file, job.mode, references);
      const saved = await transaction(async (q) => {
        const { rowCount } = await q(
          "UPDATE geminios.visits SET transcript=$3 WHERE id=$1 AND lease=$2",
          [job.id, lease, JSON.stringify(transcript)],
        );
        if (rowCount)
          await q(
            "DELETE FROM geminios.visit_voice_samples WHERE visit_id=$1",
            [job.id],
          );
        return rowCount;
      });
      if (!saved) return;
    }
    const person = await detailedPatient(org.id, job.patient_id);
    const {
      note,
      captured,
      speakers,
      intake,
      speakerOverrides,
      excludedSegments,
      transcript: reviewedTranscript,
    } = await draft(org, transcript, person.fields);
    await query(
      `UPDATE geminios.visits SET status='draft',error=NULL,note=$3,captured=$4,speakers=$5,intake=$6,speaker_overrides=$7,excluded_segments=$8,transcript=$9,lease=NULL,lease_until=NULL
      WHERE id=$1 AND lease=$2`,
      [
        job.id,
        lease,
        note,
        captured,
        speakers,
        JSON.stringify(intake),
        speakerOverrides,
        JSON.stringify(excludedSegments),
        JSON.stringify(reviewedTranscript),
      ],
    );
  } catch (error) {
    await query(
      `UPDATE geminios.visits SET status=$4,error=$3,lease=NULL,lease_until=NULL WHERE id=$1 AND lease=$2`,
      [
        job.id,
        lease,
        error.status
          ? error.message
          : "Não foi possível preparar o rascunho. Tente novamente.",
        job.previousDraft ? "draft" : "failed",
      ],
    );
  }
}

export function startWorker() {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await work();
    } catch {
      console.error("Falha na fila de consultas.");
    } finally {
      busy = false;
    }
  }, 2000);
  return async () => {
    clearInterval(timer);
    await db.end();
  };
}

export async function overview(org) {
  const [records, visits, activity] = await Promise.all([
    patientPage(org.id, { limit: 1 }),
    listVisits(org.id, { limit: 8 }),
    query(
      `WITH days AS (
      SELECT (timezone('America/Maceio',now())::date - days_ago)::date AS day FROM generate_series(6,0,-1) AS g(days_ago)
    )
    SELECT days.day::text AS day, count(v.id)::int AS total
      FROM days LEFT JOIN geminios.visits v ON v.org_id=$1
      AND v.created_at >= (days.day::timestamp AT TIME ZONE 'America/Maceio')
      AND v.created_at < ((days.day+1)::timestamp AT TIME ZONE 'America/Maceio')
      GROUP BY days.day ORDER BY days.day`,
      [org.id],
    ),
  ]);
  const {
    rows: [counts],
  } = await query(
    `SELECT count(*)::int AS total,
    count(*) FILTER (WHERE status='draft')::int AS drafts,
    count(*) FILTER (WHERE status='approved')::int AS approved FROM geminios.visits WHERE org_id=$1`,
    [org.id],
  );
  return {
    activity: activity.rows,
    visits: visits.items,
    counts: { ...counts, patients: records.total ?? records.items.length },
  };
}
