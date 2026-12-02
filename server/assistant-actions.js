import { z } from "zod";
import { httpError } from "./security.js";
import { intakeQuestions, roles, sections } from "./clinical.js";
import { correctApprovedSpeakers, saveReview, visit } from "./visits.js";
import { localDate, visitAttachment } from "./visit-files.js";

const sectionInput = z.enum(sections.map(([id]) => id));
const revision = z.number().int().nonnegative();
export const noteChangeInput = z.object({
  revision,
  section: sectionInput,
  text: z.string().trim().min(1).max(10000),
  evidence: z.array(z.number().int().nonnegative()).max(30).default([]),
});
export const voiceChangeInput = z.object({
  revision,
  segmentId: z.number().int().nonnegative(),
  role: z.enum(roles),
});
export const approveSavedInput = z.object({
  revision,
  confirmed: z.literal(true),
});

export async function scopedVisit(org, id, patientId) {
  const record = await visit(org.id, id);
  if (patientId && record.patientId !== patientId)
    throw httpError(404, "Consulta não encontrada para este paciente.");
  return record;
}

export function draftSnapshot(record, expectedRevision = record.revision) {
  if (record.status !== "draft" || !record.note || !record.transcript)
    throw httpError(
      409,
      "Somente um rascunho pronto para revisão pode ser alterado ou aprovado.",
    );
  if (record.revision !== expectedRevision)
    throw httpError(
      409,
      "A consulta mudou desde a prévia. Peça uma nova revisão antes de confirmar.",
    );
  return {
    note: record.note,
    speakers: record.speakers,
    speakerOverrides: record.speakerOverrides,
    revision: record.revision,
    intake: record.intake,
    excludedSegments: record.excludedSegments,
    skipCustom: record.captured?.skippedCustom ?? [],
  };
}
export async function approveSaved(org, user, id, data) {
  const record = await visit(org.id, id);
  return saveReview(org, id, user, draftSnapshot(record, data.revision), true);
}
export async function changeNote(org, user, id, data) {
  const record = await visit(org.id, id);
  const snapshot = draftSnapshot(record, data.revision);
  snapshot.note = {
    ...snapshot.note,
    [data.section]: { text: data.text, evidence: data.evidence },
  };
  return saveReview(org, id, user, snapshot, false);
}

export async function changeVoice(org, user, id, data) {
  const record = await visit(org.id, id);
  if (!record.transcript?.some((part) => part.id === data.segmentId))
    throw httpError(404, "Não encontrei essa fala na consulta.");
  const speakerOverrides = {
    ...record.speakerOverrides,
    [data.segmentId]: { role: data.role },
  };
  if (record.status === "approved")
    return correctApprovedSpeakers(org, id, {
      speakers: record.speakers,
      speakerOverrides,
      revision: data.revision,
    });
  return saveReview(
    org,
    id,
    user,
    { ...draftSnapshot(record, data.revision), speakerOverrides },
    false,
  );
}

const describe = (record) =>
  [record.patientName, localDate(record.createdAt)].filter(Boolean).join(" · ");
export function proposeApproval(record, outputs = ["pdf"]) {
  const snapshot = draftSnapshot(record);
  const preview = sections.flatMap(([id, label]) =>
    snapshot.note[id]?.text ? [{ label, text: snapshot.note[id].text }] : [],
  );
  if (!preview.length)
    throw httpError(
      422,
      "Preencha ao menos uma seção da anamnese antes de aprovar.",
    );
  for (const { id, text } of snapshot.intake ?? []) {
    const question = intakeQuestions.find(([key]) => key === id)?.[2];
    if (question && text) preview.push({ label: question, text });
  }
  const captured = (record.captured?.custom ?? []).filter(
    (item) => !snapshot.skipCustom.includes(item.id),
  );
  let detail = captured.length
    ? describe(record) +
      ". A aprovação também pode preencher campos personalizados vazios."
    : describe(record);
  const attachmentsAfter = [];
  for (const kind of new Set(outputs)) {
    try {
      attachmentsAfter.push(
        visitAttachment({ ...record, status: "approved" }, kind),
      );
    } catch (error) {
      if (!error.status) throw error;
      detail += " " + error.message;
    }
  }
  return {
    kind: "approval",
    title: "Aprovar anamnese · " + record.title,
    detail,
    preview,
    target: "/consultas/" + record.id,
    method: "POST",
    path: "/visits/" + record.id + "/approve-saved",
    data: { revision: record.revision, confirmed: true },
    attachmentsAfter,
  };
}

export function proposeNoteChange(record, section, text, evidence) {
  const { note } = draftSnapshot(record);
  const label = sections.find(([id]) => id === section)?.[1];
  return {
    kind: "note",
    title: "Alterar " + label,
    detail: describe(record),
    target: "/consultas/" + record.id,
    preview: [
      {
        label: "Texto atual",
        text: note[section]?.text || "Sem preenchimento.",
      },
      { label: "Texto proposto", text },
    ],
    method: "PATCH",
    path: "/visits/" + record.id + "/note-section",
    data: { revision: record.revision, section, text, evidence },
  };
}
export function proposeVoiceChange(record, segmentId, role) {
  if (!["draft", "approved"].includes(record.status))
    throw httpError(409, "A transcrição ainda não está pronta para revisão.");
  const part = record.transcript?.find((item) => item.id === segmentId);
  if (!part) throw httpError(404, "Não encontrei essa fala na consulta.");
  return {
    kind: "voice",
    title: "Atribuir fala a " + role,
    detail: describe(record),
    target: "/consultas/" + record.id,
    preview: [{ label: "Fala original", text: part.text }],
    method: "PATCH",
    path: "/visits/" + record.id + "/speaker-segment",
    data: { revision: record.revision, segmentId, role },
  };
}
