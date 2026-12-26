import { useAtomValue } from "@effect/atom-react";
import {
  dockFilePath,
  dockMachines,
  dockProjectStyle,
  dockVideoKey,
  layoutDockCards,
  snoozeUntil,
} from "@t3tools/client-runtime/state/needs-you";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type DockCards, safeDockUrl } from "@t3tools/contracts/needsYou";
import { isLoopbackHost } from "@t3tools/shared/preview";
import * as Option from "effect/Option";
import { T, useGT } from "gt-react";
import { ArrowUpRight, Box, Clock3, Folder, Layers, Orbit, Shapes } from "lucide-react";
import { useState } from "react";

import { useOpenInSystemBrowser } from "../../browser/useOpenInSystemBrowser";
import { useNowAfterDeadlines } from "../../hooks/useDeadline";
import { usePrimaryEnvironment } from "../../state/environments";
import { useEnvironmentQueryData } from "../../state/query";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useEnvironmentsWithScope, usePreparedConnection } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { NeedsYouVideo } from "./NeedsYouVideo";
import "./dock.css";

const icons = [Box, Layers, Folder, Orbit, Shapes];
const NO_CARDS: DockCards = [];

/** The decisions waiting on the user, from every connected machine that serves them. */
export function NeedsYou() {
  const primaryId = usePrimaryEnvironment()?.environmentId ?? null;
  const machines = dockMachines(useAtomValue(environmentServerConfigsAtom), primaryId);
  const readable = useEnvironmentsWithScope(machines, AuthFilesystemReadScope);
  return machines
    .filter(({ environmentId }) => readable.has(environmentId))
    .map(({ environmentId, name }) => (
      <Dock key={environmentId} environmentId={environmentId} machine={name} />
    ));
}

const snoozeKey = (environmentId: EnvironmentId, id: string) => `needs-you:${environmentId}:${id}`;

function readSnooze(environmentId: EnvironmentId, id: string): number {
  try {
    return Number(localStorage.getItem(snoozeKey(environmentId, id)));
  } catch {
    return 0;
  }
}

function Dock({
  environmentId,
  machine,
}: {
  environmentId: EnvironmentId;
  /** Names the machine when it is not this window's own. */
  machine: string | null;
}) {
  const gt = useGT();
  const cards =
    useEnvironmentQueryData(serverEnvironment.needsYou({ environmentId, input: {} })) ?? NO_CARDS;
  const connection = usePreparedConnection(environmentId);
  const onHost =
    Option.isSome(connection) && isLoopbackHost(new URL(connection.value.httpBaseUrl).hostname);
  // Bumped after a snooze is written, so the stored times are read again.
  const [, setSnoozeVersion] = useState(0);
  const [openVideo, setOpenVideo] = useState<string | null>(null);
  const open = useOpenInSystemBrowser(environmentId);
  const reveal = useAtomCommand(shellEnvironment.openInEditor);
  const snoozes = new Map(cards.map((card) => [card.id, readSnooze(environmentId, card.id)]));
  const now = useNowAfterDeadlines([...snoozes.values()]);
  if (cards.length === 0) return null;
  const { openCount, groups, waiting, snoozed } = layoutDockCards(
    cards,
    (id) => snoozes.get(id),
    now,
  );
  const pause = (id: string, value: boolean) => {
    try {
      const key = snoozeKey(environmentId, id);
      if (value) localStorage.setItem(key, String(snoozeUntil(Date.now())));
      else localStorage.removeItem(key);
    } catch {
      return;
    }
    setSnoozeVersion((version) => version + 1);
  };
  const visit = (raw: string) => {
    const url = safeDockUrl(raw);
    if (!url) return;
    const path = dockFilePath(url);
    if (path !== null) {
      // Revealing it would open a window on the other machine.
      if (!onHost) return;
      void reveal({ environmentId, input: { cwd: path, editor: "file-manager", reveal: true } });
    } else void open(url);
  };
  return (
    <section data-slot="needs-you" aria-label={gt`Needs You`}>
      <h2>
        <T>Needs You</T> <span>{openCount}</span>
        {machine !== null ? <span>{machine}</span> : null}
      </h2>
      {groups.map(({ group, items }) => (
        <div key={group}>
          <h3>{group}</h3>
          {items.map((card) => {
            const { icon, hue } = dockProjectStyle(card.project);
            const color = `light-dark(oklch(46% .14 ${hue}), oklch(80% .14 ${hue}))`;
            const Glyph = icons[icon] ?? Folder;
            return (
              <article
                key={card.id}
                style={{ borderColor: `color-mix(in oklch, ${color} 42%, transparent)` }}
              >
                <header style={{ color }}>
                  <Glyph size={15} />
                  <span>{card.project}</span>
                  <SharedTooltipTrigger
                    render={
                      <button
                        type="button"
                        aria-label={gt`Snooze ${{ title: card.title }} for two hours`}
                        onClick={() => pause(card.id, true)}
                      />
                    }
                    label={gt`Snooze for two hours`}
                  >
                    <Clock3 size={13} /> 2h
                  </SharedTooltipTrigger>
                </header>
                <p>{card.title}</p>
                {card.videos?.map((video) => {
                  const key = dockVideoKey(card.id, video);
                  return (
                    <NeedsYouVideo
                      key={key}
                      environmentId={environmentId}
                      video={video}
                      onHost={onHost}
                      expanded={openVideo === key}
                      onExpandedChange={(expanded) => setOpenVideo(expanded ? key : null)}
                      onVisit={visit}
                    />
                  );
                })}
                {card.actions
                  .filter((action) => onHost || dockFilePath(action.url) === null)
                  .map((action) => (
                    <SharedTooltipTrigger
                      key={`${action.label}
${action.url}`}
                      render={<button type="button" onClick={() => visit(action.url)} />}
                      label={action.url}
                    >
                      {action.label}
                      <ArrowUpRight size={12} />
                    </SharedTooltipTrigger>
                  ))}
              </article>
            );
          })}
        </div>
      ))}
      {waiting.length > 0 && (
        <details>
          <summary>{gt`Waiting on prerequisites · ${{ count: waiting.length }}`}</summary>
          {waiting.map((card) => (
            <p key={card.id}>{card.title}</p>
          ))}
        </details>
      )}
      {snoozed.length > 0 && (
        <details>
          <summary>{gt`Snoozed · ${{ count: snoozed.length }}`}</summary>
          {snoozed.map((card) => (
            <button key={card.id} onClick={() => pause(card.id, false)}>
              {gt`Restore ${{ title: card.title }}`}
            </button>
          ))}
        </details>
      )}
    </section>
  );
}
