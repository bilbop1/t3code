import * as Schema from "effect/Schema";
import { ThreadId } from "./baseSchemas.ts";

export const IntentPage = Schema.Struct({
  items: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      threadId: ThreadId,
      projectId: Schema.String,
      project: Schema.String,
      date: Schema.String,
      text: Schema.String,
    }),
  ),
  before: Schema.NullOr(Schema.Int),
});
export type IntentPage = typeof IntentPage.Type;
export type AtlasIntent = IntentPage["items"][number];
