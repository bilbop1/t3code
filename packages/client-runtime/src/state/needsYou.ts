import type { AssetResource } from "@t3tools/contracts/assets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ExecutionEnvironmentDescriptor } from "@t3tools/contracts/environment";
import { type DockCards, type DockVideo, safeDockUrl } from "@t3tools/contracts/needsYou";
import { isLoopbackHost } from "@t3tools/shared/preview";

export type DockCard = DockCards[number];

const SNOOZE_MS = 2 * 60 * 60 * 1000;
const GROUPS = ["Money & Deadlines", "Ready to Ship", "Quick Unlocks"] as const;

export const snoozeUntil = (now: number) => now + SNOOZE_MS;

export function isSnoozed(until: unknown, now: number) {
  return typeof until === "number" && until > now && until <= snoozeUntil(now);
}

/** A stable hue and glyph index for a project's cards. */
export function dockProjectStyle(name: string) {
  let hash = 0;
  for (const char of name) hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0;
  return { hue: Math.round((hash * 137.508) % 360), icon: hash % 5 };
}

export function layoutDockCards(
  cards: DockCards,
  snoozedUntil: (id: string) => unknown,
  now: number,
) {
  const paused = (card: DockCard) => isSnoozed(snoozedUntil(card.id), now);
  const open = cards.filter((card) => !card.waiting && !paused(card));
  return {
    openCount: open.length,
    groups: GROUPS.flatMap((group) => {
      const items = open.filter((card) => card.group === group);
      return items.length > 0 ? [{ group, items }] : [];
    }),
    waiting: cards.filter((card) => card.waiting),
    snoozed: cards.filter((card) => !card.waiting && paused(card)),
  };
}

/** The machines whose cards a client lists: its own first, unnamed, then the others by name. */
export function dockMachines(
  configs: ReadonlyMap<
    EnvironmentId,
    { readonly environment: Pick<ExecutionEnvironmentDescriptor, "label" | "capabilities"> }
  >,
  ownEnvironmentId: EnvironmentId | null,
) {
  return [...configs]
    .flatMap(([environmentId, { environment }]) =>
      environment.capabilities.needsYou === true
        ? [{ environmentId, name: environmentId === ownEnvironmentId ? null : environment.label }]
        : [],
    )
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));
}

/** The host path of a file:/// address, or null for any other address. */
export function dockFilePath(raw: string): string | null {
  const url = safeDockUrl(raw);
  if (url === null || !url.startsWith("file:")) return null;
  return decodeURIComponent(new URL(url).pathname).replace(/^\/([A-Za-z]:\/)/, "$1");
}

/** Whether only the machine that serves the cards can open the address. */
export function isHostOnlyDockUrl(raw: string): boolean {
  const url = safeDockUrl(raw);
  return url !== null && (url.startsWith("file:") || isLoopbackHost(new URL(url).hostname));
}

export type DockMediaSource =
  | { readonly kind: "url"; readonly url: string }
  /** The host signs a seekable address for the file. */
  | { readonly kind: "file"; readonly resource: AssetResource };

/** Null when this client cannot play the address. `onHost`: the client runs on that machine. */
export function dockMediaSource(raw: string, onHost: boolean): DockMediaSource | null {
  const url = safeDockUrl(raw);
  if (url === null) return null;
  const path = dockFilePath(url);
  if (path !== null) {
    const cwd = path.slice(0, path.lastIndexOf("/") + 1);
    return { kind: "file", resource: { _tag: "draft-workspace-file", cwd, path } };
  }
  return isHostOnlyDockUrl(url) && !onHost ? null : { kind: "url", url };
}

export const dockVideoKey = (cardId: string, video: Pick<DockVideo, "url">) =>
  `${cardId}\n${video.url}`;

/** `1:05` or `1:02:03`. */
export function formatDockDuration(seconds: number): string {
  const total = Math.round(seconds);
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(total % 60)}`
    : `${minutes}:${pad(total % 60)}`;
}
