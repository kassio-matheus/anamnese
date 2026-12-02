import { randomUUID } from "node:crypto";
import { db, query, transaction } from "./db.js";
import {
  demoNote,
  demoSegments,
  demoSpeakers,
  emptyCaptured,
  manualSegments,
  sourcesFor,
} from "./clinical.js";
import { draft, embed, hasAI, transcribe } from "./ai.js";
import { patient, patients } from "./crm.js";
import { httpError } from "./security.js";
import { renderPDF } from "./pdf.js";

export const summaryColumns =
  'v.id,v.patient_id AS "patientId",v.title,v.created_at AS "createdAt",v.status,v.mode,v.duration,v.approved_at AS "approvedAt"';

export async function listVisits(orgId, patientId) {
  const { rows } = await query(
    `SELECT ${summaryColumns} FROM geminios.visits v WHERE v.org_id=$1 AND ($2::uuid IS NULL OR v.patient_id=$2) ORDER BY v.created_at DESC LIMIT 250`,
    [orgId, patientId ?? null],
  );
  return rows;
}

export async function visit(orgId, id, q = query) {
  const {
    rows: [record],
  } = await q(
    `SELECT ${summaryColumns},v.transcript,v.speakers,v.note,v.captured,v.revision,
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
  const person = await patient(org.id, record.patientId);
  const data = await renderPDF(record, person.name, org);
  await q(
    "INSERT INTO geminios.visit_pdfs (visit_id, data) VALUES ($1, $2)",
    [id, data],
  );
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

export async function createVisit(org, user, input, file) {
  await patient(org.id, input.patientId);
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
      (id,org_id,patient_id,title,created_by,consent_at,mode,duration,status,transcript,speakers,note,captured)
      VALUES($1,$2,$3,$4,$5,now(),$6,$7,$8,$9,$10,$11,$12)`,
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
      ],
    );
    if (file)
      await q("INSERT INTO geminios.audio VALUES($1,$2,$3)", [
        id,
        file.mime,
        file.buffer,
      ]);
  });
  return visit(org.id, id);
}

export async function saveReview(
  org,
  id,
  user,
  { note, speakers, revision },
  approve,
) {
  const record = await visit(org.id, id);
  if (record.status !== "draft" || revision !== record.revision)
    throw httpError(409, "O rascunho mudou. Reabra a consulta para continuar.");
  if (approve && !Object.values(note).some((section) => section.text))
    throw httpError(422, "Preencha ao menos uma seção para aprovar.");
  const ids = new Set(record.transcript.map((part) => part.id));
  const voiceIds = new Set(record.transcript.map((part) => part.speaker));
  if (
    Object.values(note).some((entry) =>
      entry.evidence.some((id) => !ids.has(id)),
    ) ||
    Object.keys(speakers).some((speaker) => !voiceIds.has(speaker))
  )
    throw httpError(422, "A revisão contém referências inválidas.");
  const sources = approve ? sourcesFor(note, record.transcript, speakers) : [];
  await transaction(async (q) => {
    const { rowCount } = await q(
      `UPDATE geminios.visits SET note=$3,speakers=$4,revision=revision+1,
      status=CASE WHEN $7 THEN 'approved' ELSE status END, approved_at=CASE WHEN $7 THEN now() ELSE NULL END,
      approved_by=CASE WHEN $7 THEN $6::uuid ELSE NULL END WHERE org_id=$1 AND id=$2 AND status='draft' AND revision=$5`,
      [org.id, id, note, speakers, revision, user.id, approve],
    );
    if (!rowCount) throw httpError(409, "O rascunho mudou. Reabra a consulta.");
    if (approve) await archivePDF(q, org, id);
    for (const source of sources) {
      await q(
        "INSERT INTO geminios.sources(visit_id,source_id,kind,body,starts_at) VALUES($1,$2,$3,$4,$5)",
        [id, source.id, source.kind, source.body, source.start],
      );
    }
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
          "UPDATE geminios.sources SET embedding=$3 WHERE visit_id=$1 AND source_id=$2",
          [id, batch[index].id, vectors[index]],
        );
      }
    });
  }
}

export async function retryVisit(org, id) {
  if (!hasAI(org))
    throw httpError(
      409,
      "Configure uma chave OpenAI para processar consultas.",
    );
  const { rowCount } = await query(
    `UPDATE geminios.visits SET status='queued',error=NULL,lease=NULL,attempts=0
    WHERE id=$1 AND org_id=$2 AND status='failed'`,
    [id, org.id],
  );
  if (!rowCount)
    throw httpError(
      409,
      "Apenas falhas de processamento podem ser reenviadas.",
    );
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
    ) RETURNING id,org_id,mode,transcript,attempts`,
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
      transcript = await transcribe(org, file, job.mode);
      await query(
        "UPDATE geminios.visits SET transcript=$3 WHERE id=$1 AND lease=$2",
        [job.id, lease, JSON.stringify(transcript)],
      );
    }
    const { note, captured, speakers } = await draft(org, transcript);
    await query(
      `UPDATE geminios.visits SET status='draft',note=$3,captured=$4,speakers=$5,lease=NULL,lease_until=NULL
      WHERE id=$1 AND lease=$2`,
      [job.id, lease, note, captured, speakers],
    );
  } catch (error) {
    await query(
      `UPDATE geminios.visits SET status='failed',error=$3,lease=NULL,lease_until=NULL WHERE id=$1 AND lease=$2`,
      [
        job.id,
        lease,
        error.status
          ? error.message
          : "Não foi possível preparar o rascunho. Tente novamente.",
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
  const [records, visits] = await Promise.all([
    patients(org.id),
    listVisits(org.id),
  ]);
  const names = new Map(records.map((p) => [p.id, p.name]));
  const {
    rows: [counts],
  } = await query(
    `SELECT count(*)::int AS total,
    count(*) FILTER (WHERE status='draft')::int AS drafts,
    count(*) FILTER (WHERE status='approved')::int AS approved FROM geminios.visits WHERE org_id=$1`,
    [org.id],
  );
  return {
    patients: records,
    visits: visits.map((item) => ({
      ...item,
      patientName: names.get(item.patientId) ?? "Paciente indisponível",
    })),
    counts: { ...counts, patients: records.length },
  };
}
