import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  renameThreadGroupFolderPatch,
  THREAD_GROUP_SORT_ORDER_LABELS,
} from "@t3tools/client-runtime/state/thread-group-folders";
import { ThreadGroupSortOrder } from "@t3tools/contracts/settings";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import * as Schema from "effect/Schema";
import { T, useGT, useMessages } from "gt-react";
import {
  ArrowDownWideNarrowIcon,
  EllipsisIcon,
  FolderIcon,
  FolderMinusIcon,
  FolderOpenIcon,
  PencilIcon,
} from "lucide-react";
import { useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import {
  readCanEditThreadGroupFolders,
  useThreadGroupFolders,
  useUpdateThreadGroupFolders,
} from "../../state/threadGroupFolders";
import { textDirection } from "../../textDirection";
import { useUiStateStore } from "../../uiStateStore";
import { animateSidebarLayoutChanges } from "../Sidebar.logic";
import { openThreadGroupFolderDialog } from "../ThreadGroupFolderDialog";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { resolveHeadingStatus } from "./SidebarThreadGroup";
import {
  resolveThreadStatusPresentation,
  SIDEBAR_SORTABLE_DRAG_DISABLED,
  TopStatusIcon,
} from "./SidebarThreadRow";

const isSortOrder = Schema.is(ThreadGroupSortOrder);

export function ThreadGroupSortSubmenu() {
  const m = useMessages();
  const sortOrder = useClientSettings((settings) => settings.sidebarThreadGroupSortOrder);
  return (
    <MenuSub>
      <MenuSubTrigger>
        <ArrowDownWideNarrowIcon />
        <T>Sort groups by</T>
      </MenuSubTrigger>
      <MenuSubPopup>
        <MenuRadioGroup
          value={sortOrder}
          onValueChange={(value) => {
            if (isSortOrder(value))
              void updateClientSettings({ sidebarThreadGroupSortOrder: value });
          }}
        >
          {ThreadGroupSortOrder.literals.map((order) => (
            <MenuRadioItem key={order} value={order}>
              {m(THREAD_GROUP_SORT_ORDER_LABELS[order])}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuSubPopup>
    </MenuSub>
  );
}

export interface SidebarGroupFolder {
  readonly id: string;
  readonly name: string;
  readonly groupCount: number;
  readonly members: readonly EnvironmentThreadShell[];
  readonly collapsed: boolean;
  readonly active: boolean;
}

/** The heading of a folder of thread groups. Its groups follow it. */
export function SidebarThreadGroupFolder(props: {
  readonly folder: SidebarGroupFolder;
  readonly onToggle: () => void;
}) {
  const gt = useGT();
  const { id, name, members, collapsed, active, groupCount } = props.folder;
  const folders = useThreadGroupFolders();
  const update = useUpdateThreadGroupFolders();
  const [menuOpen, setMenuOpen] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const openMenu = () => {
    setCanEdit(readCanEditThreadGroupFolders());
    setMenuOpen(true);
  };
  const localLastVisitedAtById = useUiStateStore((state) =>
    collapsed ? state.threadLastVisitedAtById : null,
  );
  const headingStatus = localLastVisitedAtById
    ? resolveHeadingStatus(members, localLastVisitedAtById)
    : null;
  const status = headingStatus
    ? resolveThreadStatusPresentation(gt, { ...headingStatus, woke: false })
    : null;
  // Only follows the rows a drag moves; the folder itself is not dragged.
  const { setNodeRef, transform, transition } = useSortable({
    id,
    disabled: SIDEBAR_SORTABLE_DRAG_DISABLED,
    animateLayoutChanges: animateSidebarLayoutChanges,
  });
  const Icon = collapsed ? FolderIcon : FolderOpenIcon;
  return (
    <li
      ref={setNodeRef}
      data-testid="sidebar-group-folder"
      className="group/thread-group relative flex h-9 shrink-0 list-none items-center pt-1"
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onContextMenu={(event) => {
        event.preventDefault();
        if (event.currentTarget.contains(event.target as Node)) openMenu();
      }}
    >
      <button
        type="button"
        data-sidebar-row={id}
        aria-expanded={!collapsed}
        onClick={props.onToggle}
        className={cn(
          "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md ps-1.5 pe-2.5 text-left text-sm font-semibold outline-none any-pointer-coarse:pe-9 hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          active
            ? "text-sidebar-foreground"
            : "text-sidebar-foreground/85 hover:text-sidebar-foreground",
        )}
      >
        <Icon aria-hidden className="size-4 shrink-0 text-icon-muted" />
        <span className="min-w-0 flex-1 truncate" dir={textDirection(name)}>
          {name}
        </span>
        <span
          className={cn(
            "flex min-w-3 items-center justify-center gap-1.5 text-xs font-normal text-secondary-label tabular-nums not-any-pointer-coarse:group-any-hover/thread-group:opacity-0",
            menuOpen && "not-any-pointer-coarse:opacity-0",
          )}
        >
          {status ? (
            <>
              <TopStatusIcon
                icon={status.icon}
                className={status.icon === "waiting" ? "text-info-foreground" : status.className}
              />
              <span className="sr-only">{status.label}</span>
            </>
          ) : null}
          <span aria-label={gt`Groups: ${{ count: groupCount }}`}>{groupCount}</span>
        </span>
      </button>
      <Menu open={menuOpen} onOpenChange={(open) => (open ? openMenu() : setMenuOpen(false))}>
        <span
          className={cn(
            "absolute top-1 right-0.5 bottom-0 flex items-center opacity-0 group-any-hover/thread-group:opacity-100 has-[:focus-visible]:opacity-100 any-pointer-coarse:opacity-100 sm:right-1",
            menuOpen && "opacity-100",
          )}
        >
          <MenuTrigger
            render={
              <Button
                data-sidebar-action-for={id}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Folder actions for ${{ name }}`}
              />
            }
          >
            <EllipsisIcon />
          </MenuTrigger>
        </span>
        <MenuPopup align="end">
          <ThreadGroupSortSubmenu />
          <MenuSeparator />
          <MenuItem
            disabled={!canEdit}
            onClick={() => openThreadGroupFolderDialog({ kind: "rename", folder: name })}
          >
            <PencilIcon />
            <T>Rename folder</T>
          </MenuItem>
          <MenuItem
            disabled={!canEdit}
            onClick={() => void update(renameThreadGroupFolderPatch(folders, name, null))}
          >
            <FolderMinusIcon />
            <T>Remove folder, keep groups</T>
          </MenuItem>
        </MenuPopup>
      </Menu>
    </li>
  );
}
