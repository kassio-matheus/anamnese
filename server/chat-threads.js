import { z } from "zod";
import { query, transaction } from "./db.js";
import { httpError } from "./security.js";

const columns = `id,title,updated_at AS "updatedAt",patient_id AS "patientId",
  patient_name AS "patientName",COALESCE(pending_until>now(),false) AS busy`;
const scoped = "org_id=$1 AND user_id=$2";
const missing = () => httpError(404, "Conversa não encontrada.");
const turnColumns = "id,position,question,reply,uploaded";

async function getThread(q, [orgId, userId, id], lock = "") {
  const {
    rows: [record],
  } = await q(
    `SELECT ${columns} FROM geminios.chat_threads WHERE ${scoped} AND id=$3 ${lock}`,
    [orgId, userId, id],
  );
  if (!record) throw missing();
  return record;
}

export async function threadList(orgId, userId, { q, limit = 20, cursor }) {
  let boundary = [null, null];
  if (cursor) {
    try {
      boundary = JSON.parse(Buffer.from(cursor, "base64url").toString());
      if (
        !Array.isArray(boundary) ||
        !Number.isFinite(Date.parse(boundary[0])) ||
        !z.uuid().safeParse(boundary[1]).success
      )
        throw new Error();
    } catch {
      throw httpError(422, "Página do histórico inválida.");
    }
  }
  const { rows } = await query(
    `SELECT ${columns},updated_at::text AS boundary FROM geminios.chat_threads WHERE ${scoped}
     AND (pending_until>now() OR EXISTS(SELECT 1 FROM geminios.chat_turns t WHERE t.thread_id=chat_threads.id))
     AND ($3='' OR strpos(lower(title),lower($3))>0 OR strpos(lower(patient_name),lower($3))>0)
     AND ($4::timestamptz IS NULL OR (updated_at,id)<($4::timestamptz,$5::uuid))
     ORDER BY updated_at DESC,id DESC LIMIT $6`,
    [orgId, userId, q, ...boundary, limit + 1],
  );
  const items = rows.slice(0, limit);
  return {
    items: items.map(({ boundary, ...record }) => record),
    next:
      rows.length > limit
        ? Buffer.from(
            JSON.stringify([items.at(-1).boundary, items.at(-1).id]),
          ).toString("base64url")
        : null,
  };
}
export async function startThread(orgId, userId, { id, title, patient }) {
  await query(
    "INSERT INTO geminios.chat_threads(id,org_id,user_id,title,patient_id,patient_name) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(id) DO NOTHING",
    [id, orgId, userId, title, patient?.id ?? null, patient?.name ?? null],
  );
  return getThread(query, [orgId, userId, id]);
}
export async function showThread(owner, before) {
  return transaction(async (q) => {
    const thread = await getThread(q, owner, "FOR SHARE");
    const { rows } = await q(
      `SELECT ${turnColumns} FROM geminios.chat_turns WHERE thread_id=$1 AND ($2::bigint IS NULL OR position<$2)
       ORDER BY position DESC LIMIT 26`,
      [thread.id, before ?? null],
    );
    const items = rows.slice(0, 25).reverse();
    return {
      thread,
      items,
      older: rows.length > 25 ? items[0].position : null,
    };
  });
}
export async function renameThread([orgId, userId, id], title) {
  await query(
    `UPDATE geminios.chat_threads SET title=$4 WHERE ${scoped} AND id=$3`,
    [orgId, userId, id, title],
  );
  return getThread(query, [orgId, userId, id]);
}
export async function deleteThread(owner) {
  const { rowCount } = await query(
    `DELETE FROM geminios.chat_threads WHERE ${scoped} AND id=$3`,
    owner,
  );
  if (!rowCount) throw missing();
}

export async function beginTurn(owner, requestId, question) {
  return transaction(async (q) => {
    const thread = await getThread(q, owner, "FOR UPDATE");
    const {
      rows: [saved],
    } = await q(
      "SELECT reply FROM geminios.chat_turns WHERE thread_id=$1 AND id=$2",
      [thread.id, requestId],
    );
    if (saved) return { thread, saved: saved.reply };
    if (thread.busy)
      throw httpError(
        409,
        "Esta conversa ainda está recebendo uma resposta. Tente novamente em instantes.",
      );
    await q(
      "UPDATE geminios.chat_threads SET pending_request=$2,pending_until=now()+interval '4 minutes' WHERE id=$1",
      [thread.id, requestId],
    );
    const terms = [
      ...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []),
    ]
      .slice(0, 16)
      .join("|");
    const { rows } = await q(
      `
      WITH recent AS (
        SELECT id,position,question,reply,attachment_context FROM geminios.chat_turns WHERE thread_id=$1 ORDER BY position DESC LIMIT 12
      ), earlier AS (
        SELECT id,position,question,reply,attachment_context FROM geminios.chat_turns
        WHERE thread_id=$1 AND position < (SELECT min(position) FROM recent)
        AND to_tsvector('portuguese',question || ' ' || coalesce(reply->>'answer','')) @@ to_tsquery('portuguese',$2)
        ORDER BY ts_rank(to_tsvector('portuguese',question || ' ' || coalesce(reply->>'answer','')),to_tsquery('portuguese',$2)) DESC,position DESC LIMIT 4
      ), first AS (
        SELECT id,position,question,reply,attachment_context FROM geminios.chat_turns
        WHERE thread_id=$1 ORDER BY position LIMIT 1
      )
      SELECT * FROM (SELECT * FROM recent UNION ALL SELECT * FROM earlier UNION ALL SELECT * FROM first) results
      ORDER BY position`,
      [thread.id, terms],
    );
    const history = [...new Map(rows.map((row) => [row.id, row])).values()].map(
      (row) => ({
        question: row.question,
        answer: row.reply.answer?.slice(0, 4000),
        references: [
          ...(row.reply.sources ?? []),
          ...(row.reply.attachments ?? []),
        ]
          .filter((item) => item.patientId || item.visitId)
          .slice(0, 8)
          .map(({ patientId, visitId, segmentId }) => ({
            patientId,
            visitId,
            segmentId,
          })),
        attachmentContext: row.attachment_context,
      }),
    );
    return { thread, history };
  });
}
export async function finishTurn(
  owner,
  requestId,
  { question, reply, uploaded, attachmentContext },
) {
  const { action, ...historyReply } = reply;
  // A historical proposal is information only. A new preview must be requested to execute it.
  if (action) {
    historyReply.pendingOutcome = true;
    historyReply.actionTitle = action.title;
  }
  await transaction(async (q) => {
    const { rowCount } = await q(
      `
      UPDATE geminios.chat_threads SET pending_request=NULL,pending_until=NULL,updated_at=clock_timestamp()
      WHERE ${scoped} AND id=$3 AND pending_request=$4`,
      [...owner, requestId],
    );
    if (!rowCount)
      throw httpError(409, "A conversa mudou antes de salvar a resposta.");
    await q(
      "INSERT INTO geminios.chat_turns(id,thread_id,question,reply,uploaded,attachment_context) VALUES($1,$2,$3,$4,$5,$6)",
      [
        requestId,
        owner[2],
        question,
        historyReply,
        JSON.stringify(uploaded),
        attachmentContext,
      ],
    );
  });
}
export function releaseTurn(owner, requestId) {
  return query(
    `UPDATE geminios.chat_threads SET pending_request=NULL,pending_until=NULL WHERE ${scoped} AND id=$3 AND pending_request=$4`,
    [...owner, requestId],
  );
}
export async function saveOutcome(owner, turnId, reply) {
  const { rowCount } = await query(
    `UPDATE geminios.chat_turns t SET reply=t.reply - 'pendingOutcome' || $5::jsonb
     FROM geminios.chat_threads h WHERE h.org_id=$1 AND h.user_id=$2 AND h.id=$3
     AND t.thread_id=h.id AND t.id=$4 AND t.reply->>'pendingOutcome'='true'`,
    [...owner, turnId, reply],
  );
  if (!rowCount) throw missing();
}
