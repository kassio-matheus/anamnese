import { randomUUID } from "node:crypto";
import { patientPage, writePatient } from "./crm.js";
import { query, transaction } from "./db.js";
import { visit } from "./visits.js";

export async function publishDemoData(orgId) {
  const patients = await patientsFor(orgId);
  return transaction(async (q) => {
    await q("SELECT pg_advisory_xact_lock(901116)");
    const id = randomUUID();
    const patientIds = patients.map((record) => record.id);
    const {
      rows: [dataset],
    } = await q(
      `INSERT INTO geminios.demo_datasets(id, patients, fields, profiles, visits, sources)
       SELECT $1, $3,
         (SELECT coalesce(jsonb_agg(to_jsonb(f)-'org_id'), '[]') FROM geminios.patient_fields f WHERE f.org_id=$2),
         (SELECT coalesce(jsonb_agg(to_jsonb(p)-'org_id'), '[]') FROM geminios.patient_details p WHERE p.org_id=$2 AND p.patient_id=ANY($4::uuid[])),
         (SELECT coalesce(jsonb_agg(to_jsonb(v) - ARRAY['org_id','created_by','approved_by','lease','lease_until','error'] ORDER BY v.created_at,v.id), '[]')
          FROM geminios.visits v WHERE v.org_id=$2 AND v.patient_id=ANY($4::uuid[])),
         (SELECT coalesce(jsonb_agg(to_jsonb(s)), '[]') FROM geminios.sources s
          JOIN geminios.visits v ON v.id=s.visit_id WHERE v.org_id=$2 AND v.patient_id=ANY($4::uuid[]))
       RETURNING jsonb_array_length(patients) AS patients,jsonb_array_length(visits) AS visits`,
      [id, orgId, JSON.stringify(patients), patientIds],
    );
    await q(
      `INSERT INTO geminios.demo_dataset_audio(dataset_id,visit_id,mime,data)
       SELECT $1,a.visit_id,a.mime,a.data FROM geminios.audio a
       JOIN geminios.visits v ON v.id=a.visit_id
       WHERE v.org_id=$2 AND v.patient_id=ANY($3::uuid[])`,
      [id, orgId, patientIds],
    );
    return dataset;
  });
}

async function patientsFor(orgId) {
  const patients = [];
  let cursor;
  do {
    const page = await patientPage(orgId, { cursor, limit: 50 });
    patients.push(...page.items);
    cursor = page.next;
  } while (cursor);
  return patients;
}

const patientIdentity = (record) =>
  JSON.stringify([
    record.name,
    record.birthDate,
    record.email,
    record.phone,
    record.notes,
  ]);

function mappedValues(values, fieldIds) {
  return Object.fromEntries(
    Object.entries(values ?? {}).flatMap(([id, value]) =>
      fieldIds.has(id) ? [[fieldIds.get(id), value]] : [],
    ),
  );
}

export async function seedDemoData(orgId, userId) {
  const {
    rows: [imported],
  } = await query(
    "SELECT first_visit FROM geminios.demo_data_imports WHERE org_id=$1",
    [orgId],
  );
  if (imported) return imported.first_visit;
  const { rowCount: published } = await query(
    "SELECT 1 FROM geminios.demo_datasets LIMIT 1",
  );
  if (!published) return null;
  return transaction(async (q) => {
    await q("SELECT pg_advisory_xact_lock(hashtextextended($1,901116))", [
      orgId,
    ]);
    const {
      rows: [existing],
    } = await q(
      "SELECT first_visit FROM geminios.demo_data_imports WHERE org_id=$1",
      [orgId],
    );
    if (existing) return existing.first_visit;
    const {
      rows: [dataset],
    } = await q(
      `SELECT * FROM geminios.demo_datasets WHERE id=COALESCE(
         (SELECT dataset_id FROM geminios.demo_workspace_editions WHERE org_id=$1),
         (SELECT id FROM geminios.demo_datasets ORDER BY published_at DESC,id DESC LIMIT 1)
       ) FOR SHARE`,
      [orgId],
    );
    if (!dataset) return null;

    const fieldIds = new Map();
    for (const field of dataset.fields) {
      const {
        rows: [mapped],
      } = await q(
        `INSERT INTO geminios.patient_fields(id,org_id,label,prompt) VALUES($1,$2,$3,$4)
         ON CONFLICT(org_id,label) DO UPDATE SET label=EXCLUDED.label RETURNING id`,
        [randomUUID(), orgId, field.label, field.prompt],
      );
      fieldIds.set(field.id, mapped.id);
    }
    const currentPatients = await patientsFor(orgId);
    const matches = Map.groupBy(currentPatients, patientIdentity);
    const profiles = new Map(
      dataset.profiles.map((record) => [record.patient_id, record]),
    );
    const patientIds = new Map();
    const orderedPatients = dataset.patients.toSorted((a, b) =>
      (a.createdAt ?? "").localeCompare(b.createdAt ?? ""),
    );
    for (const record of orderedPatients) {
      // Reuse an identical patient if a previous copy was interrupted after the CRM write.
      const person =
        matches.get(patientIdentity(record))?.shift() ??
        (await writePatient(orgId, record));
      patientIds.set(record.id, person.id);
      const profile = profiles.get(record.id);
      if (profile)
        await q(
          `INSERT INTO geminios.patient_details(org_id,patient_id,details,custom_values) VALUES($1,$2,$3,$4)
           ON CONFLICT(org_id,patient_id) DO UPDATE SET
           details=EXCLUDED.details || patient_details.details, custom_values=EXCLUDED.custom_values || patient_details.custom_values`,
          [
            orgId,
            person.id,
            profile.details,
            mappedValues(profile.custom_values, fieldIds),
          ],
        );
    }

    const { rows: [publicOwner] } = await q(
      `SELECT m.user_id FROM geminios.public_demo_workspace d
       JOIN geminios.memberships m ON m.org_id=d.org_id AND m.role='owner'
       WHERE d.org_id=$1 LIMIT 1`,
      [orgId],
    );
    const author = publicOwner?.user_id ?? userId;
    const visitIds = new Map();
    for (const original of dataset.visits) {
      const patientId = patientIds.get(original.patient_id);
      if (!patientId) continue;
      const id = randomUUID();
      visitIds.set(original.id, id);
      const stored =
        original.status === "approved" || original.status === "draft";
      const captured = original.captured
        ? {
            ...original.captured,
            custom: (original.captured.custom ?? []).flatMap((field) =>
              fieldIds.has(field.id)
                ? [{ ...field, id: fieldIds.get(field.id) }]
                : [],
            ),
            skippedCustom: (original.captured.skippedCustom ?? []).flatMap(
              (fieldId) =>
                fieldIds.has(fieldId) ? [fieldIds.get(fieldId)] : [],
            ),
          }
        : null;
      await q(
        `INSERT INTO geminios.visits
         (id,org_id,patient_id,created_by,approved_by,title,mode,status,created_at,consent_at,approved_at,duration,
          note,transcript,captured,speakers,speaker_overrides,excluded_segments,intake,bookmarks,patient_name,error)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
        [
          id,
          orgId,
          patientId,
          author,
          original.status === "approved" ? author : null,
          original.title,
          original.mode,
          stored ? original.status : "failed",
          original.created_at,
          original.consent_at,
          original.approved_at,
          original.duration,
          original.note,
          JSON.stringify(original.transcript),
          captured,
          original.speakers,
          original.speaker_overrides,
          JSON.stringify(original.excluded_segments),
          JSON.stringify(original.intake),
          JSON.stringify(original.bookmarks),
          original.patient_name,
          stored
            ? null
            : "Reenvie o processamento desta consulta de demonstração.",
        ],
      );
    }

    const mapping = JSON.stringify(
      [...visitIds].map(([source, target]) => ({ source, target })),
    );
    await q(
      `INSERT INTO geminios.audio(visit_id,mime,data)
       SELECT x.target,a.mime,a.data FROM geminios.demo_dataset_audio a
       JOIN jsonb_to_recordset($2::jsonb) AS x(source uuid,target uuid) ON x.source=a.visit_id
       WHERE a.dataset_id=$1`,
      [dataset.id, mapping],
    );
    const sources = dataset.sources.flatMap((record) => {
      const mapped = visitIds.get(record.visit_id);
      return mapped ? [{ ...record, visit_id: mapped }] : [];
    });
    await q(
      `INSERT INTO geminios.sources(visit_id,source_id,kind,body,starts_at,embedding)
       SELECT r.visit_id,r.source_id,r.kind,r.body,r.starts_at,r.embedding
       FROM jsonb_to_recordset($1::jsonb) AS r(visit_id uuid,source_id text,kind text,body text,starts_at numeric,embedding real[])`,
      [JSON.stringify(sources)],
    );
    const featured =
      dataset.visits.find((item) => item.status === "draft") ??
      dataset.visits[0];
    const first = visitIds.get(featured?.id) ?? null;
    await q(
      "INSERT INTO geminios.demo_data_imports(org_id,first_visit) VALUES($1,$2)",
      [orgId, first],
    );
    return first;
  });
}

export async function featuredDemoVisit(org, user) {
  const id = await seedDemoData(org.id, user.id);
  if (!id) return null;
  return visit(org.id, id).catch((error) => {
    if (error.status === 404) return null;
    throw error;
  });
}
