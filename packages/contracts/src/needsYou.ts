import * as Schema from "effect/Schema";

export const DockCards = Schema.Array(
  Schema.Struct({
    id: Schema.String,
    title: Schema.String,
    project: Schema.String,
    group: Schema.Literals(["Money & Deadlines", "Ready to Ship", "Quick Unlocks"]),
    waiting: Schema.Boolean,
    actions: Schema.Array(Schema.Struct({ label: Schema.String, url: Schema.String })),
  }),
);
export type DockCards = typeof DockCards.Type;

export function safeDockUrl(raw: string) {
  if (!/^(?:https?:\/\/|file:\/\/\/)/i.test(raw) || /[\u0000-\u001f\\]/.test(raw)) return null;
  try {
    const url = new URL(raw);
    if (url.username || url.password) return null;
    if (url.protocol === "file:") {
      const path = decodeURIComponent(url.pathname);
      if (
        url.host ||
        url.search ||
        url.hash ||
        /^\/{2}/.test(path) ||
        /[\u0000-\u001f\\]/.test(path)
      )
        return null;
    }
    return url.href;
  } catch {
    return null;
  }
}
