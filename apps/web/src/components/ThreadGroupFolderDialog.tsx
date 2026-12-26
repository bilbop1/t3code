import { threadGroupName } from "@t3tools/client-runtime/state/thread-groups";
import {
  renameThreadGroupFolderPatch,
  threadGroupFolderPatch,
} from "@t3tools/client-runtime/state/thread-group-folders";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { T, useGT } from "gt-react";
import { FolderIcon } from "lucide-react";
import { useState } from "react";
import { create } from "zustand";

import { randomUUID } from "../lib/utils";
import { useThreadGroupFolders, useUpdateThreadGroupFolders } from "../state/threadGroupFolders";
import { DialogWindow } from "./DialogWindow";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";
import { Input } from "./ui/input";

type Request =
  | { readonly kind: "create"; readonly group: ThreadGroup }
  | { readonly kind: "rename"; readonly folder: string };

const useRequest = create<{ request: (Request & { key: string }) | null }>(() => ({
  request: null,
}));

export function openThreadGroupFolderDialog(request: Request) {
  useRequest.setState({ request: { ...request, key: randomUUID() } });
}

export function ThreadGroupFolderDialogHost() {
  const request = useRequest((state) => state.request);
  if (!request) return null;
  const close = () => {
    if (useRequest.getState().request === request) useRequest.setState({ request: null });
  };
  return (
    <DialogWindow key={request.key} onWindowClosed={close}>
      <ThreadGroupFolderDialog request={request} close={close} />
    </DialogWindow>
  );
}

function ThreadGroupFolderDialog({ request, close }: { request: Request; close: () => void }) {
  const gt = useGT();
  const folders = useThreadGroupFolders();
  const update = useUpdateThreadGroupFolders();
  const [name, setName] = useState(request.kind === "rename" ? request.folder : "");
  const folderName = threadGroupName(name);
  const renaming = request.kind === "rename";
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogPopup className="sm:max-w-sm">
        <form
          className="flex min-h-0 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            if (folderName === null) return;
            void update(
              request.kind === "rename"
                ? renameThreadGroupFolderPatch(folders, request.folder, folderName)
                : threadGroupFolderPatch([request.group], folderName),
            );
            close();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              <span className="flex items-center gap-2">
                <FolderIcon className="size-4" />
                {renaming ? gt`Rename folder` : gt`New folder`}
              </span>
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Input
              aria-label={gt`Folder name`}
              dir="auto"
              autoFocus
              placeholder={gt`Folder name`}
              value={name}
              maxLength={80}
              onChange={(event) => setName(event.target.value)}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={close}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" disabled={folderName === null}>
              {renaming ? gt`Save` : gt`Create folder`}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
