import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import type { ServerConfig } from "@t3tools/contracts/server";
import type { ThreadGroupSortOrder } from "@t3tools/contracts/settings";
import * as Equal from "effect/Equal";
import { Atom } from "effect/reactivity";
import { msg } from "gt-i18n";

import type { EnvironmentThreadShell } from "./models.ts";
import { threadGroups } from "./threadGroups.ts";
import type { ThreadMoveAvailability } from "./threadOrder.ts";
import { resolveThreadActivityTimestampMs } from "./threadSort.ts";

/** Folder name by thread group id, over every connected machine. */
export type ThreadGroupFolders = ReadonlyMap<string, string>;

export const NO_THREAD_GROUP_FOLDERS: ThreadGroupFolders = new Map();

export interface ThreadGroupArrangement {
  readonly sort: ThreadGroupSortOrder;
  readonly folders: ThreadGroupFolders;
}

type ArrangedThread = Pick<
  EnvironmentThreadShell,
  "group" | "latestUserMessageAt" | "latestRun" | "updatedAt"
>;

/**
 * Orders the group blocks of the Active section and gathers each folder's groups at the place of
 * its first one. Ungrouped threads stay last, in their own order. `recent` ranks a group by its
 * working members, then by its newest message or run. It never reads a stream's own update time,
 * so a reply being written does not shuffle the list.
 */
export function arrangeThreadGroups<T extends ArrangedThread>(
  threads: readonly T[],
  arrangement: ThreadGroupArrangement,
  isWorking: (thread: T) => boolean,
): readonly T[] {
  const { sort, folders } = arrangement;
  const groups = threadGroups(threads);
  if (groups.size === 0 || (sort === "manual" && folders.size === 0)) return threads;
  const blocks = [...groups].map(([id, members]) => ({
    folder: folders.get(id) ?? null,
    name: members[0]!.group!.name,
    working: sort === "recent" && members.some(isWorking),
    activityAt: sort === "recent" ? Math.max(...members.map(resolveThreadActivityTimestampMs)) : 0,
    members,
  }));
  if (sort === "recent") {
    blocks.sort((a, b) => Number(b.working) - Number(a.working) || b.activityAt - a.activityAt);
  } else if (sort === "name") {
    blocks.sort(
      (a, b) =>
        (a.folder ?? a.name).localeCompare(b.folder ?? b.name) || a.name.localeCompare(b.name),
    );
  }
  const result: T[] = [];
  const placed = new Set<string>();
  for (const block of blocks) {
    if (block.folder === null) result.push(...block.members);
    else if (!placed.has(block.folder)) {
      placed.add(block.folder);
      for (const other of blocks) if (other.folder === block.folder) result.push(...other.members);
    }
  }
  result.push(...threads.filter((thread) => !thread.group));
  return result;
}

/**
 * While groups sort themselves, a move only orders a thread inside its own group: a step past the
 * group's edge would write a key and change nothing on screen. `ordered` is the section's order.
 */
export function limitMovesToGroups<
  T extends Pick<EnvironmentThreadShell, "environmentId" | "id" | "group">,
>(
  ordered: readonly T[],
  moves: ReadonlyMap<string, ThreadMoveAvailability>,
): ReadonlyMap<string, ThreadMoveAvailability> {
  const limited = new Map(moves);
  ordered.forEach((thread, index) => {
    const key = `${thread.environmentId}:${thread.id}`;
    const move = moves.get(key);
    if (!thread.group || !move) return;
    limited.set(key, {
      canMoveUp: move.canMoveUp && ordered[index - 1]?.group?.id === thread.group.id,
      canMoveDown: move.canMoveDown && ordered[index + 1]?.group?.id === thread.group.id,
    });
  });
  return limited;
}

/** Saved with the collapsed groups. No group id has this shape. */
export const threadGroupFolderKey = (name: string) => `folder:${name}`;

/** The saved list with the folder collapsed or expanded. Folders start expanded. */
export function toggleThreadGroupFolder(toggled: readonly string[], name: string): string[] {
  const key = threadGroupFolderKey(name);
  return toggled.includes(key) ? toggled.filter((id) => id !== key) : [...toggled, key];
}

/**
 * One machine's folder wins over another's for a group both list, in the order given, so every
 * client reads the same folder while a machine is behind.
 */
export function mergeThreadGroupFolders(
  settings: Iterable<{ readonly threadGroupFolders?: Readonly<Record<string, string>> } | null>,
): ThreadGroupFolders {
  const folders = new Map<string, string>();
  for (const entry of settings) {
    for (const [groupId, name] of Object.entries(entry?.threadGroupFolders ?? {})) {
      if (!folders.has(groupId)) folders.set(groupId, name);
    }
  }
  return folders.size === 0 ? NO_THREAD_GROUP_FOLDERS : folders;
}

export const THREAD_GROUP_SORT_ORDER_LABELS: Record<ThreadGroupSortOrder, string> = {
  recent: msg("Recent activity"),
  name: msg("Name"),
  manual: msg("Manual"),
};

/** Offered next to the folders in use, so a first folder takes one press. The names are data. */
const STARTER_FOLDERS = ["Channels", "Labs & Builds", "Money & Ops", "Tools & System"];

/** The folders a group can move to: those in use, then the starters not in use yet. */
export function threadGroupFolderChoices(folders: ThreadGroupFolders): string[] {
  const used = threadGroupFolderNames(folders);
  const taken = new Set(used.map((name) => name.toLowerCase()));
  return [...used, ...STARTER_FOLDERS.filter((name) => !taken.has(name.toLowerCase()))];
}

type ServerConfigs = ReadonlyMap<EnvironmentId, ServerConfig>;

/** Folders over every connected machine. Holds its value while other settings change. */
export function createThreadGroupFoldersAtom(serverConfigsAtom: Atom.Atom<ServerConfigs>) {
  return Atom.make((get) =>
    mergeThreadGroupFolders(
      [...get(serverConfigsAtom)]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([, config]) => config.settings),
    ),
  ).pipe(
    Atom.withEquality((a: ThreadGroupFolders, b: ThreadGroupFolders) =>
      Equal.equals([...a], [...b]),
    ),
    Atom.withLabel("thread-group-folders"),
  );
}

/** The machines a folder change is written to: all that store folders, so they stay in step. */
export function threadGroupFolderTargets(
  serverConfigs: ServerConfigs,
  canOperate: (environmentId: EnvironmentId) => boolean,
): EnvironmentId[] {
  return [...serverConfigs].flatMap(([environmentId, config]) =>
    config.environment.capabilities.threadGroupFolders === true && canOperate(environmentId)
      ? [environmentId]
      : [],
  );
}

/** Every folder in use, by name. */
export function threadGroupFolderNames(folders: ThreadGroupFolders): string[] {
  return [...new Set(folders.values())].sort((a, b) => a.localeCompare(b));
}

/** The setting patch that files `groups` under `folder`, or takes them out of theirs with null. */
export function threadGroupFolderPatch(
  groups: readonly Pick<ThreadGroup, "id">[],
  folder: string | null,
) {
  return { threadGroupFolders: Object.fromEntries(groups.map(({ id }) => [id, folder])) };
}

/** The patch that renames a folder, or with null removes it and keeps its groups. */
export function renameThreadGroupFolderPatch(
  folders: ThreadGroupFolders,
  from: string,
  to: string | null,
) {
  return threadGroupFolderPatch(
    [...folders].flatMap(([id, name]) => (name === from ? [{ id }] : [])),
    to,
  );
}
