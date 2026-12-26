import { safeDockUrl, type DockCards, type DockVideo } from "@t3tools/contracts/needsYou";
import { mediaMimeType } from "@t3tools/shared/mediaPreview";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

type Row = Record<string, unknown>;
const rows = (value: unknown): Row[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is Row => item !== null && typeof item === "object" && !Array.isArray(item),
      )
    : [];
const text = (field: unknown) => (typeof field === "string" ? field.trim() : "");

const fileName = (url: string) => {
  const last = new URL(url).pathname.split("/").at(-1) ?? "";
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
};

// `videos` and `video_url` name videos outright; a link counts when its address ends in a video type.
function videosOf(row: Row, links: readonly Row[], cardTitle: string): DockVideo[] {
  const videos = new Map<string, DockVideo>();
  const add = (source: Row, title: string) => {
    const url = safeDockUrl(text(source.url));
    if (!url || videos.has(url)) return;
    const posterUrl = safeDockUrl(text(source.poster_url));
    const seconds = source.duration_seconds;
    videos.set(url, {
      title: title || fileName(url) || cardTitle,
      url,
      ...(posterUrl ? { posterUrl } : {}),
      ...(typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0
        ? { durationSeconds: seconds }
        : {}),
    });
  };
  for (const video of rows(row.videos)) add(video, text(video.title));
  add(
    { url: row.video_url, poster_url: row.poster_url, duration_seconds: row.duration_seconds },
    text(row.video_title),
  );
  for (const link of links) {
    const url = safeDockUrl(text(link.url));
    if (url && mediaMimeType(url)?.startsWith("video/")) add(link, fileName(url));
  }
  return [...videos.values()];
}

function group(row: Row): DockCards[number]["group"] {
  const topic = [row.category, row.bucket, row.title].join(" ");
  if (
    row.deadline_at ||
    row.deadline_note ||
    /money|deadline|billing|payout|payment|invoice|renewal|expir/i.test(topic)
  )
    return "Money & Deadlines";
  if (/publish|ship|release|upload|ready.to.post/i.test(topic)) return "Ready to Ship";
  return "Quick Unlocks";
}

export function readCards(source: unknown): DockCards {
  const ledger = rows([source])[0];
  if (!ledger || ledger.ok === false) return [];
  const all = rows(ledger.blockers);
  const closed = new Set(
    all.filter((r) => /^(closed|done|resolved)$/i.test(text(r.status))).map((r) => text(r.id)),
  );
  const cards: DockCards[number][] = [];
  const seen = new Set<string>();
  function add(row: Row, waiting: boolean) {
    const id = text(row.id),
      title = text(row.title);
    if (
      !id ||
      !title ||
      seen.has(id) ||
      (text(row.status) && !/^(open|ready|waiting|blocked|queued)$/i.test(text(row.status)))
    )
      return;
    seen.add(id);
    const links = rows(row.actions);
    if (!links.length) links.push({ label: row.action_label, url: row.action_url });
    const actions = waiting
      ? []
      : links.flatMap((link) => {
          const url = safeDockUrl(text(link.url));
          return url ? [{ label: text(link.label) || "Open", url }] : [];
        });
    const videos = waiting ? [] : videosOf(row, links, title);
    cards.push({
      id,
      title,
      waiting,
      project: text(row.project) || text(row.target) || text(row.bucket) || "Workspace",
      group: group(row),
      actions,
      ...(videos.length > 0 ? { videos } : {}),
    });
  }
  if (Array.isArray(ledger.ready_frontier)) {
    for (const row of rows(ledger.ready_frontier))
      add(row, /^(waiting|blocked|queued)$/i.test(text(row.status)));
    for (const row of rows(ledger.queued_behind)) add(row, true);
  } else {
    for (const row of all)
      add(
        row,
        /^(waiting|blocked|queued)$/i.test(text(row.status)) ||
          (row.requires != null &&
            (!Array.isArray(row.requires) ||
              row.requires.some((id: unknown) => !closed.has(text(id))))),
      );
  }
  return cards;
}

/** The trusted ledger file whose cards the clients show. Empty turns the dock off. */
export const needsYouLedgerPath = Config.String("T3_NEEDS_YOU_LEDGER").pipe(
  Config.withDefault(""),
  Config.map((path) => path.trim()),
);

const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

/** The ledger's cards. A missing or broken file lists none. */
export const readNeedsYouCards = Effect.fn("NeedsYou.readCards")(function* () {
  const path = yield* Effect.orElseSucceed(needsYouLedgerPath, () => "");
  if (!path) return [];
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* fileSystem.readFileString(path).pipe(
    Effect.flatMap(decodeJson),
    Effect.map(readCards),
    Effect.orElseSucceed((): DockCards => []),
  );
});
