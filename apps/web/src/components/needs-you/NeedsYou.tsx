import { useEnvironmentScope } from "../../state/session";
import {
  AuthFilesystemReadScope,
  AuthOrchestrationReadScope,
  DockCards,
  safeDockUrl,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Box, Layers, Folder, Orbit, Shapes, Clock3, ArrowUpRight } from "lucide-react";
import { useState, useEffect } from "react";
import { usePrimaryEnvironment } from "../../state/environments";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOpenInSystemBrowser } from "../../browser/useOpenInSystemBrowser";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary/target";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import { projectStyle, isSnoozed, snoozeUntil } from "./model";
import "./dock.css";

const decode = Schema.decodeUnknownSync(DockCards);
const icons = [Box, Layers, Folder, Orbit, Shapes];
const groups = ["Money & Deadlines", "Ready to Ship", "Quick Unlocks"] as const;

export function NeedsYou() {
  const primary = usePrimaryEnvironment();
  const files = useEnvironmentScope(primary?.environmentId ?? null, AuthFilesystemReadScope);
  const read = useEnvironmentScope(primary?.environmentId ?? null, AuthOrchestrationReadScope);
  return files && read && primary?.serverConfig?.environment.capabilities.needsYou ? (
    <Dock key={primary.environmentId} environmentId={primary.environmentId} />
  ) : null;
}

function Dock({ environmentId }: { environmentId: EnvironmentId }) {
  const [cards, setCards] = useState<DockCards>([]);
  const [now, setNow] = useState(Date.now);
  const open = useOpenInSystemBrowser(environmentId);
  const reveal = useAtomCommand(shellEnvironment.openInEditor);
  const key = (id: string) => "needs-you:" + environmentId + ":" + id;
  useEffect(() => {
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      try {
        const bearer = await readDesktopPrimaryBearerToken();
        const result = await fetch(resolvePrimaryEnvironmentHttpUrl("/api/needs-you"), {
          signal: controller.signal,
          redirect: "error",
          credentials: "same-origin",
          headers: bearer ? { Authorization: "Bearer " + bearer } : {},
        });
        const next = result.ok ? decode(await result.json()) : [];
        if (!controller.signal.aborted) setCards(next);
      } catch {
        if (!controller.signal.aborted) setCards([]);
      }
      if (!controller.signal.aborted) {
        setNow(Date.now());
        timer = window.setTimeout(refresh, 60000);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, []);
  if (!cards.length) return null;
  const paused = (id: string) => {
    try {
      return isSnoozed(Number(localStorage.getItem(key(id))), now);
    } catch {
      return false;
    }
  };
  const pause = (id: string, value: boolean) => {
    try {
      if (value) localStorage.setItem(key(id), String(snoozeUntil(Date.now())));
      else localStorage.removeItem(key(id));
      setNow(Date.now());
    } catch {
      return;
    }
  };
  const waiting = cards.filter((c) => c.waiting);
  const hidden = cards.filter((c) => !c.waiting && paused(c.id));
  function visit(raw: string) {
    const url = safeDockUrl(raw);
    if (!url) return;
    if (url.startsWith("file:")) {
      const path = decodeURIComponent(new URL(url).pathname).replace(/^\/([A-Za-z]:\/)/, "$1");
      void reveal({ environmentId, input: { cwd: path, editor: "file-manager", reveal: true } });
    } else void open(url);
  }
  return (
    <section className="needs-you" aria-label="Needs You">
      <h2>
        Needs You <span>{cards.length - hidden.length - waiting.length}</span>
      </h2>
      {groups.map((group) => {
        const items = cards.filter((c) => !c.waiting && !paused(c.id) && c.group === group);
        if (!items.length) return null;
        return (
          <div key={group}>
            <h3>{group}</h3>
            {items.map((c) => {
              const { icon, color } = projectStyle(c.project);
              const Glyph = icons[icon] ?? Folder;
              return (
                <article
                  key={c.id}
                  style={{ borderColor: "color-mix(in oklch," + color + " 42%,transparent)" }}
                >
                  <header style={{ color }}>
                    <Glyph size={15} />
                    <span>{c.project}</span>
                    <button
                      title="Snooze for two hours"
                      aria-label={"Snooze " + c.title + " for two hours"}
                      onClick={() => pause(c.id, true)}
                    >
                      <Clock3 size={13} /> 2h
                    </button>
                  </header>
                  <p>{c.title}</p>
                  {c.actions.map((action, i) => (
                    <button key={i} title={action.url} onClick={() => visit(action.url)}>
                      {action.label}
                      <ArrowUpRight size={12} />
                    </button>
                  ))}
                </article>
              );
            })}
          </div>
        );
      })}
      {waiting.length > 0 && (
        <details>
          <summary>Waiting on prerequisites · {waiting.length}</summary>
          {waiting.map((c) => (
            <p key={c.id}>{c.title}</p>
          ))}
        </details>
      )}
      {hidden.length > 0 && (
        <details>
          <summary>Snoozed · {hidden.length}</summary>
          {hidden.map((c) => (
            <button key={c.id} onClick={() => pause(c.id, false)}>
              Restore {c.title}
            </button>
          ))}
        </details>
      )}
    </section>
  );
}
