import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  createThreadGroupFoldersAtom,
  renameThreadGroupFolderPatch,
  threadGroupFolderPatch,
  threadGroupFolderTargets,
} from "@t3tools/client-runtime/state/thread-group-folders";
import { threadGroupName } from "@t3tools/client-runtime/state/thread-groups";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import * as Cause from "effect/Cause";
import { msg } from "gt-i18n";

import { m } from "../i18n/messages.ts";
import { alert, prompt } from "../ui/uikit.ts";
import { appAtomRegistry } from "./registry.ts";
import { readEnvironmentScope, serverEnvironment } from "./server.ts";
import { environmentServerConfigsAtom } from "./threadList.ts";

const threadGroupFoldersAtom = createThreadGroupFoldersAtom(environmentServerConfigsAtom);

export const useThreadGroupFolders = () => useAtomValue(threadGroupFoldersAtom);

const readTargets = () =>
  threadGroupFolderTargets(appAtomRegistry.get(environmentServerConfigsAtom), (environmentId) =>
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
  );

/** Whether a connected machine stores folders and lets this phone change them. */
export const readCanEditThreadGroupFolders = () => readTargets().length > 0;

async function update(patch: ReturnType<typeof threadGroupFolderPatch>) {
  const results = await Promise.all(
    readTargets().map((environmentId) =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.updateSettings,
        { environmentId, input: { patch } },
        { reportFailure: false },
      ),
    ),
  );
  const failed = results.find((result) => result._tag === "Failure");
  if (failed?._tag !== "Failure") return;
  alert(
    m(msg("Could not update the folder")),
    errorDisplayMessage(Cause.squash(failed.cause), m) ||
      m(msg("Check the connection and try again.")),
  );
}

export const moveThreadGroupToFolder = (group: Pick<ThreadGroup, "id">, folder: string | null) =>
  update(threadGroupFolderPatch([group], folder));

export async function moveThreadGroupToNewFolder(group: Pick<ThreadGroup, "id">) {
  const entered = await prompt({
    title: m(msg("New folder")),
    message: "",
    placeholder: m(msg("Folder name")),
    initialValue: "",
    confirmText: m(msg("Save")),
  });
  const name = entered === undefined ? null : threadGroupName(entered);
  if (name !== null) await moveThreadGroupToFolder(group, name);
}

export async function renameThreadGroupFolder(folder: string) {
  const entered = await prompt({
    title: m(msg("Rename folder")),
    message: "",
    placeholder: m(msg("Folder name")),
    initialValue: folder,
    confirmText: m(msg("Save")),
  });
  const name = entered === undefined ? null : threadGroupName(entered);
  if (name === null || name === folder) return;
  await update(
    renameThreadGroupFolderPatch(appAtomRegistry.get(threadGroupFoldersAtom), folder, name),
  );
}

export const removeThreadGroupFolder = (folder: string) =>
  update(renameThreadGroupFolderPatch(appAtomRegistry.get(threadGroupFoldersAtom), folder, null));
