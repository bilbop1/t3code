import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
import { T, Var, msg, useGT, useMessages } from "gt-react";
import {
  Check,
  Pin,
  Grid2X2,
  List,
  Play,
  Pause,
  Folder,
  Layers,
  Compass,
  Shapes,
  Box,
  X,
  ArrowUpRight,
} from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { IntentPage, type AtlasIntent } from "@t3tools/contracts/intentAtlas";
import * as Schema from "effect/Schema";
import { readDesktopPrimaryBearerToken } from "../../environments/primary/desktopAuth";
import { resolvePrimaryEnvironmentHttpUrl } from "../../environments/primary/target";
import { day, through, headline, readMark, writeMark, type Marks } from "./model";
import { shuffleSnap } from "./shuffleSnap";
import "./atlas.css";

const decode = Schema.decodeUnknownSync(IntentPage);
const icons = [Folder, Layers, Compass, Shapes, Box];
const STATUS_OPTIONS = [
  { value: "All", label: msg("All") },
  { value: "Open", label: msg("Open") },
  { value: "Done", label: msg("Done") },
  { value: "Pinned", label: msg("Pinned") },
] as const;

function identity(id: string) {
  let hash = 0;
  for (const c of id) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) >>> 0;
  const hue = (hash * 137.508) % 360;
  return {
    color: "light-dark(oklch(43% .14 " + hue + "),oklch(81% .14 " + hue + "))",
    Icon: icons[hash % icons.length] ?? Folder,
  };
}
async function fetchPage(before: number | null, signal: AbortSignal) {
  const bearer = await readDesktopPrimaryBearerToken();
  const url = resolvePrimaryEnvironmentHttpUrl(
    "/api/intent-atlas",
    before ? { before: String(before) } : {},
  );
  const response = await fetch(url, {
    signal,
    redirect: "error",
    credentials: "same-origin",
    headers: bearer ? { Authorization: "Bearer " + bearer } : {},
  });
  if (!response.ok) throw new Error("History unavailable");
  return decode(await response.json());
}

function useLayout(items: readonly AtlasIntent[]) {
  const [computed, setComputed] = useState<{
    readonly items: readonly AtlasIntent[];
    readonly result: ReturnType<typeof shuffleSnap>;
  } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- computes grid layout in a dedicated Web Worker and terminates it on item change or unmount
  useEffect(() => {
    const docs = items.map(({ text, projectId }) => ({ text: text.slice(0, 4096), projectId }));
    if (!docs.length) return;
    const worker = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<ReturnType<typeof shuffleSnap>>) =>
      setComputed({ items, result: e.data });
    worker.onerror = () => setComputed({ items, result: shuffleSnap(docs) });
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- Worker.postMessage has no targetOrigin parameter
    worker.postMessage(docs);
    return () => worker.terminate();
  }, [items]);
  return computed?.items === items ? computed.result : null;
}

export default function Atlas({
  environmentId,
  close,
}: {
  environmentId: EnvironmentId;
  close: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const [items, setItems] = useState<readonly AtlasIntent[]>([]);
  const [before, setBefore] = useState<number | null>(null);
  const [request, setRequest] = useState({ cursor: null as number | null });
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [list, setList] = useState(false);
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const [status, setStatus] = useState("All");
  const [selected, setSelected] = useState("");
  const [index, setIndex] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [marks, setMarks] = useState(new Map<string, Marks>());
  const [unsaved, setUnsaved] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens and closes the imperative HTMLDialogElement top-layer modal on mount/unmount
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches paginated history with AbortController tied to the active request
  useEffect(() => {
    const controller = new AbortController();
    void fetchPage(request.cursor, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setItems((old) =>
          [...old, ...page.items].sort((a, b) => Date.parse(a.date) - Date.parse(b.date)),
        );
        setMarks((old) => {
          const next = new Map(old);
          for (const row of page.items) {
            try {
              next.set(row.id, readMark(localStorage, "atlas:" + environmentId + ":" + row.id));
            } catch {
              /* In-memory marks still work. */
            }
          }
          return next;
        });
        setBefore(page.before);
        setIndex(null);
        setPlaying(false);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [request, environmentId]);

  const projectGroups = new Map<string, { name: string; count: number }>();
  for (const item of items)
    projectGroups.set(item.projectId, {
      name: item.project,
      count: (projectGroups.get(item.projectId)?.count ?? 0) + 1,
    });
  const projects = Array.from(projectGroups).sort((a, b) => b[1].count - a[1].count);
  const scope = project ? items.filter((item) => item.projectId === project) : items;
  const layout = useLayout(scope);
  const dayCounts = new Map<string, number>();
  for (const row of scope) {
    const key = day(row.date);
    dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1);
  }
  const days = Array.from(dayCounts);
  const maxDay = days.reduce((max, [, n]) => Math.max(max, n), 1);
  const end = Math.max(0, days.length - 1);
  const position = index ?? end;
  const cutoff = days[position]?.[0];
  const activePlaying = playing && position < end;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- advances timeline scrubber on a window timer while playback is active
  useEffect(() => {
    if (!activePlaying) return;
    const timer = window.setTimeout(
      () => {
        const nextPosition = position + 1;
        setIndex(nextPosition);
        if (nextPosition >= end) setPlaying(false);
      },
      Math.max(70, Math.min(600, 12000 / days.length)),
    );
    return () => window.clearTimeout(timer);
  }, [activePlaying, position, end, days.length]);

  const search = query.toLowerCase().trim();
  const shown = scope.flatMap((item, i) => {
    const mark = marks.get(item.id);
    if (
      !through(item.date, cutoff) ||
      (search &&
        !item.text.toLowerCase().includes(search) &&
        !item.project.toLowerCase().includes(search)) ||
      (status === "Pinned" && !mark?.pinned) ||
      (status === "Done" && !mark?.done) ||
      (status === "Open" && mark?.done)
    )
      return [];
    return [{ item, slot: layout?.slots[i] ?? i, mark }];
  });
  const current = shown.find((row) => row.item.id === selected);
  function triggerRequest(cursor: number | null) {
    setLoading(true);
    setFailed(false);
    setRequest({ cursor });
  }
  function focus(id: string) {
    setProject(id);
    setIndex(null);
    setPlaying(false);
    setSelected("");
  }
  function toggle(id: string, field: keyof Marks) {
    const mark = marks.get(id) ?? { done: false, pinned: false };
    const next = { ...mark, [field]: !mark[field] };
    setMarks(new Map(marks).set(id, next));
    try {
      writeMark(localStorage, "atlas:" + environmentId + ":" + id, next);
    } catch {
      setUnsaved(true);
    }
  }
  return createPortal(
    <dialog aria-label={gt`Intent Atlas`} ref={dialog} data-intent-atlas="" onCancel={close}>
      <header>
        <h1>
          <Grid2X2 />
          <T>Intent Atlas</T>
        </h1>
        <span>
          <T>
            <Var>{shown.length.toLocaleString()}</Var> of <Var>{scope.length.toLocaleString()}</Var>{" "}
            messages
          </T>
        </span>
        <input
          type="search"
          placeholder={gt`Search your words…`}
          aria-label={gt`Search your words`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select aria-label={gt`Status`} value={status} onChange={(e) => setStatus(e.target.value)}>
          {STATUS_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {m(option.label)}
            </option>
          ))}
        </select>
        <button aria-pressed={!list} onClick={() => setList(false)}>
          <Grid2X2 size={15} />
          <T>Map</T>
        </button>
        <button aria-pressed={list} onClick={() => setList(true)}>
          <List size={15} />
          <T>List</T>
        </button>
        <button aria-label={gt`Close atlas`} onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div data-ia-body="">
        <nav aria-label={gt`Projects`}>
          <button aria-pressed={!project} onClick={() => focus("")}>
            <Layers size={16} />
            <T>All projects</T> <small>{items.length}</small>
          </button>
          {projects.map(([id, p]) => {
            const { Icon, color } = identity(id);
            return (
              <button key={id} aria-pressed={id === project} onClick={() => focus(id)}>
                <Icon size={16} color={color} />
                <span>{p.name}</span>
                <small>{p.count}</small>
              </button>
            );
          })}
          {loading ? (
            <p role="status">
              <T>Loading history…</T>
            </p>
          ) : failed ? (
            <button onClick={() => triggerRequest(request.cursor)}>
              <T>History unavailable. Retry</T>
            </button>
          ) : before ? (
            <button onClick={() => triggerRequest(before)}>
              <T>Load earlier messages</T>
            </button>
          ) : null}
          {unsaved && (
            <p>
              <T>Storage unavailable. Changes last until you close this view.</T>
            </p>
          )}
        </nav>
        <main>
          {!shown.length ? (
            <p>
              {loading
                ? gt`Loading…`
                : failed
                  ? gt`Could not read history.`
                  : before
                    ? gt`No matches in the loaded messages. Try loading earlier messages.`
                    : gt`No matching messages.`}
            </p>
          ) : list ? (
            <table>
              <thead>
                <tr>
                  <th>
                    <T>Sent</T>
                  </th>
                  <th>
                    <T>Project</T>
                  </th>
                  <th>
                    <T>Message</T>
                  </th>
                  <th>
                    <T>Done</T>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown
                  .slice()
                  .reverse()
                  .map(({ item, mark }) => (
                    <tr key={item.id}>
                      <td>{day(item.date)}</td>
                      <td>
                        <button
                          style={{ color: identity(item.projectId).color }}
                          onClick={() => focus(item.projectId)}
                        >
                          {item.project}
                        </button>
                      </td>
                      <td>
                        <button onClick={() => setSelected(item.id)}>
                          {mark?.pinned && <Pin size={14} />}
                          {headline(item.text)}
                        </button>
                        {headline(item.text) !== item.text && <p>{item.text}</p>}
                      </td>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={gt`Done: ${{ text: headline(item.text) }}`}
                          checked={mark?.done ?? false}
                          onChange={() => toggle(item.id, "done")}
                        />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : !layout ? (
            <p>
              <T>Arranging messages…</T>
            </p>
          ) : (
            <div
              data-ia-grid=""
              style={{
                gridTemplateColumns: "repeat(" + layout.columns + ",minmax(36px,1fr))",
                gridTemplateRows: "repeat(" + layout.rows + ",minmax(36px,1fr))",
              }}
            >
              {shown.map(({ item, slot, mark }) => {
                const { Icon, color } = identity(item.projectId);
                return (
                  <button
                    key={item.id}
                    aria-label={headline(item.text)}
                    aria-pressed={selected === item.id}
                    style={{
                      color,
                      gridColumn: (slot % layout.columns) + 1,
                      gridRow: Math.floor(slot / layout.columns) + 1,
                    }}
                    onClick={() => setSelected(item.id)}
                  >
                    {mark?.done ? (
                      <Check aria-label={gt`Done`} />
                    ) : mark?.pinned ? (
                      <Pin aria-label={gt`Pinned`} />
                    ) : (
                      <Icon />
                    )}
                    <span>{headline(item.text)}</span>
                  </button>
                );
              })}
            </div>
          )}
        </main>
        {current && (
          <aside>
            <button aria-label={gt`Close message`} onClick={() => setSelected("")}>
              <X size={16} />
            </button>
            <button
              style={{ color: identity(current.item.projectId).color }}
              onClick={() => focus(current.item.projectId)}
            >
              {current.item.project}
            </button>
            <time>{new Date(current.item.date).toLocaleString()}</time>
            <blockquote>{current.item.text}</blockquote>
            <button
              aria-pressed={current.mark?.pinned ?? false}
              onClick={() => toggle(selected, "pinned")}
            >
              <Pin size={15} />
              {current.mark?.pinned ? gt`Unpin` : gt`Pin`}
            </button>
            <button
              aria-pressed={current.mark?.done ?? false}
              onClick={() => toggle(selected, "done")}
            >
              <Check size={15} />
              {current.mark?.done ? gt`Reopen` : gt`Mark done`}
            </button>
            <button
              onClick={() => {
                void navigate({
                  to: "/$environmentId/$threadId",
                  params: { environmentId, threadId: current.item.threadId },
                });
                close();
              }}
            >
              <T>Open thread</T> <ArrowUpRight size={15} />
            </button>
          </aside>
        )}
      </div>
      <footer>
        <button
          aria-label={activePlaying ? gt`Pause` : gt`Play`}
          disabled={!end}
          onClick={() => {
            if (!activePlaying && position === end) setIndex(0);
            setPlaying(!activePlaying);
          }}
        >
          {activePlaying ? <Pause size={17} /> : <Play size={17} />}
        </button>
        <span>{cutoff ?? gt`No dates`}</span>
        <div>
          <div data-ia-histogram="">
            {days.map(([d, n], i) => (
              <i
                key={d}
                style={{
                  height: Math.max(7, (100 * n) / maxDay) + "%",
                  opacity: i <= position ? 1 : 0.23,
                }}
              />
            ))}
          </div>
          <input
            type="range"
            aria-label={gt`Show messages through`}
            aria-valuetext={cutoff}
            min={0}
            max={end}
            value={position}
            onChange={(e) => {
              setPlaying(false);
              setIndex(Number(e.target.value));
            }}
          />
        </div>
        <button
          onClick={() => {
            setIndex(null);
            setPlaying(false);
          }}
        >
          <T>Latest</T>
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}
