import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  createThreadGroupFoldersAtom,
  threadGroupFolderTargets,
  type threadGroupFolderPatch,
} from "@t3tools/client-runtime/state/thread-group-folders";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { useGT, useMessages } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentServerConfigsAtom, serverEnvironment } from "./server";
import { readEnvironmentScope } from "./session";
import { useAtomCommand } from "./use-atom-command";

export const threadGroupFoldersAtom = createThreadGroupFoldersAtom(environmentServerConfigsAtom);

export const useThreadGroupFolders = () => useAtomValue(threadGroupFoldersAtom);

const readTargets = () =>
  threadGroupFolderTargets(appAtomRegistry.get(environmentServerConfigsAtom), (environmentId) =>
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope),
  );

/** Whether a connected machine stores folders and lets this session change them. */
export const readCanEditThreadGroupFolders = () => readTargets().length > 0;

/** Writes a folder change to every machine that stores folders. */
export function useUpdateThreadGroupFolders() {
  const gt = useGT();
  const m = useMessages();
  const update = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  return async (patch: ReturnType<typeof threadGroupFolderPatch>) => {
    const results = await Promise.all(
      readTargets().map((environmentId) => update({ environmentId, input: { patch } })),
    );
    const failed = results.find((result) => result._tag === "Failure");
    if (!failed) return;
    toastManager.add({
      type: "error",
      title: gt`Could not update the folder`,
      description:
        thrownErrorMessage(squashAtomCommandFailure(failed), m) ??
        gt`Check the connection and try again.`,
    });
  };
}
