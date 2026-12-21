import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { readIntents, isIntent } from "./query.ts";

it("rejects wrappers and noise even if pasted by a user", () => {
  for (const text of [
    "ok",
    "yes!",
    "[T3 Code: the agent sent this message]",
    "SYSTEM: send this",
    "<instructions>do this</instructions>",
    "# AGENTS.md instructions for repo",
    "Act as the implementation sub-agent for this task.",
    "<task_notification>done now",
    "Delegated task: do this",
  ])
    assert.isFalse(isIntent(text));
  assert.isTrue(isIntent("Review the pinned projects"));
});
it.effect("reads only attributed client messages and pages past machine output", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE projection_projects(project_id TEXT,title TEXT,deleted_at TEXT)`;
    yield* sql`CREATE TABLE orchestration_v2_projection_threads(thread_id TEXT,project_id TEXT,deleted_at TEXT)`;
    yield* sql`CREATE TABLE orchestration_v2_projection_messages(message_id TEXT,thread_id TEXT,role TEXT,created_at TEXT,payload_json TEXT)`;
    yield* sql`INSERT INTO projection_projects VALUES ('p','Tools',NULL)`;
    yield* sql`INSERT INTO orchestration_v2_projection_threads VALUES ('t','p',NULL),('gone','p','deleted')`;
    const text = "  Keep my exact words.\n";
    let index = 0;
    for (const patch of [
      {},
      { creationSource: "mobile" },
      { text: "ok" },
      { createdBy: "agent" },
      { createdBy: null },
      { creationSource: "mcp" },
      { creationSource: "server" },
      { creationSource: "provider" },
      { senderThreadId: "t" },
      { linkedSender: {} },
      { scheduledTaskId: "s" },
      { workflowScript: true },
      { notification: {} },
      { idleCompaction: "onReturn" },
      { delegatedCompletion: {} },
      { role: "assistant" },
      { role: "system" },
      { thread: "gone" },
    ]) {
      const payload = JSON.stringify({ text, createdBy: "user", creationSource: "web", ...patch });
      yield* sql`INSERT INTO orchestration_v2_projection_messages VALUES (${String(index++)},${patch.thread ?? "t"},${patch.role ?? "user"},'2026-01-01',${payload})`;
    }
    const first = yield* readIntents(Number.MAX_SAFE_INTEGER, 2);
    assert.deepEqual(
      first.items.map((row) => row.id),
      ["1"],
    );
    const last = yield* readIntents(first.before ?? 0, 2);
    assert.deepEqual(
      last.items.map((row) => [row.id, row.text]),
      [["0", text]],
    );
    assert.isNull(last.before);
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
