import { useAtomValue } from "@effect/atom-react";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  createThreadGroupFoldersAtom,
  threadGroupFolderTargets,
  type threadGroupFolderPatch,
} from "@t3tools/client-runtime/state/thread-group-folders";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import * as Cause from "effect/Cause";
import { type M, msg } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import { appAtomRegistry } from "./atom-registry";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { readEnvironmentScope } from "./session";

const threadGroupFoldersAtom = createThreadGroupFoldersAtom(environmentServerConfigsAtom);

export const useThreadGroupFolders = () => useAtomValue(threadGroupFoldersAtom);
export const readThreadGroupFolders = () => appAtomRegistry.get(threadGroupFoldersAtom);

const readTargets = () =>
  threadGroupFolderTargets(appAtomRegistry.get(environmentServerConfigsAtom), (environmentId) =>
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
  );

/** Whether a connected machine stores folders and lets this phone change them. */
export function useCanEditThreadGroupFolders() {
  useAtomValue(environmentServerConfigsAtom);
  return readTargets().length > 0;
}

/** Writes a folder change to every machine that stores folders. */
export async function updateThreadGroupFolders(
  patch: ReturnType<typeof threadGroupFolderPatch>,
  m: M,
) {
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
  Dialog.alert(
    m(msg("Could not update the folder")),
    errorDisplayMessage(Cause.squash(failed.cause), m) ||
      m(msg("Check the connection and try again.")),
  );
}
