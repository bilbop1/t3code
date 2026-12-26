import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import type { AtlasIntent, IntentPage } from "@t3tools/contracts/intentAtlas";

const boilerplate =
  /(?:\[t3 code\s*:|#\s*agents\.md instructions|<(?:instructions|environment_context|system|developer|user_instructions|task_notification|subagent_notification|system-reminder|t3_code[^>]*|turn_aborted)\b|^\s*(?:system|developer|assistant|agent relay|delegated task|task notification|scheduled task)\s*:|^\s*act as the .*sub-agent|^\s*you are (?:codex|an? .*agent)\b|^\s*message type:\s*(?:message|final_answer))/imu;

const words = new Intl.Segmenter(undefined, { granularity: "word" });
export function isIntent(text: string) {
  if (boilerplate.test(text)) return false;
  let count = 0;
  for (const word of words.segment(text)) if (word.isWordLike && ++count === 2) return true;
  return false;
}

// Use an insertion cursor so new messages cannot move earlier pages during a read.
// Keep the original text intact. Sorting by sent date happens after paging.
export const readIntents = Effect.fn("IntentAtlas.read")(function* (before: number, limit = 500) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<AtlasIntent & { cursor: number }>`
 SELECT m.rowid AS cursor,m.message_id AS id,m.thread_id AS threadId,
 t.project_id AS projectId,p.title AS project,m.created_at AS date,
 json_extract(m.payload_json,'$.text') AS text
 FROM orchestration_v2_projection_messages AS m
 JOIN orchestration_v2_projection_threads AS t ON t.thread_id=m.thread_id
 JOIN projection_projects AS p ON p.project_id=t.project_id
 WHERE m.rowid < ${before} AND m.role='user' AND t.deleted_at IS NULL AND p.deleted_at IS NULL
 AND json_extract(m.payload_json,'$.createdBy')='user'
 AND json_extract(m.payload_json,'$.creationSource') IN ('web','mobile')
 AND json_extract(m.payload_json,'$.scheduledTaskId') IS NULL
 AND json_extract(m.payload_json,'$.senderThreadId') IS NULL
 AND json_extract(m.payload_json,'$.linkedSender') IS NULL
 AND json_extract(m.payload_json,'$.notification') IS NULL
 AND json_extract(m.payload_json,'$.idleCompaction') IS NULL
 AND json_extract(m.payload_json,'$.delegatedCompletion') IS NULL
 AND coalesce(json_extract(m.payload_json,'$.workflowScript'),0)=0
 AND json_type(m.payload_json,'$.text')='text'
 ORDER BY m.rowid DESC LIMIT ${limit + 1}`;
  const items = rows
    .slice(0, limit)
    .flatMap(({ cursor: _, ...item }) =>
      isIntent(item.text) && Number.isFinite(Date.parse(item.date)) ? [item] : [],
    );
  return {
    items,
    before: rows.length > limit ? (rows[limit - 1]?.cursor ?? null) : null,
  } satisfies IntentPage;
});
