import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "@tanstack/react-router";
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
  const [layout, setLayout] = useState<ReturnType<typeof shuffleSnap> | null>(null);
  useEffect(() => {
    setLayout(null);
    const docs = items.map(({ text, projectId }) => ({ text: text.slice(0, 4096), projectId }));
    if (!docs.length) return;
    const worker = new Worker(new URL("./layout.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<ReturnType<typeof shuffleSnap>>) => setLayout(e.data);
    worker.onerror = () => setLayout(shuffleSnap(docs));
    worker.postMessage(docs);
    return () => worker.terminate();
  }, [items]);
  return layout;
}

export default function Atlas({
  environmentId,
  close,
}: {
  environmentId: EnvironmentId;
  close: () => void;
}) {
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
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setFailed(false);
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

  const projects = useMemo(() => {
    const groups = new Map<string, { name: string; count: number }>();
    for (const item of items)
      groups.set(item.projectId, {
        name: item.project,
        count: (groups.get(item.projectId)?.count ?? 0) + 1,
      });
    return Array.from(groups).sort((a, b) => b[1].count - a[1].count);
  }, [items]);
  const scope = useMemo(
    () => (project ? items.filter((item) => item.projectId === project) : items),
    [project, items],
  );
  const layout = useLayout(scope);
  const days = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of scope) {
      const key = day(row.date);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return Array.from(counts);
  }, [scope]);
  const maxDay = days.reduce((max, [, n]) => Math.max(max, n), 1);
  const end = Math.max(0, days.length - 1);
  const position = index ?? end;
  const cutoff = days[position]?.[0];
  useEffect(() => {
    if (!playing) return;
    if (position >= end) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(
      () => setIndex(position + 1),
      Math.max(70, Math.min(600, 12000 / days.length)),
    );
    return () => window.clearTimeout(timer);
  }, [playing, position, end, days.length]);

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
    <dialog aria-label="Intent Atlas" ref={dialog} className="intent-atlas" onCancel={close}>
      <header>
        <h1>
          <Grid2X2 />
          Intent Atlas
        </h1>
        <span>
          {shown.length.toLocaleString()} of {scope.length.toLocaleString()} messages
        </span>
        <input
          type="search"
          placeholder="Search your words…"
          aria-label="Search your words"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          {["All", "Open", "Done", "Pinned"].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button aria-pressed={!list} onClick={() => setList(false)}>
          <Grid2X2 size={15} />
          Map
        </button>
        <button aria-pressed={list} onClick={() => setList(true)}>
          <List size={15} />
          List
        </button>
        <button aria-label="Close atlas" onClick={close}>
          <X size={18} />
        </button>
      </header>
      <div className="ia-body">
        <nav aria-label="Projects">
          <button aria-pressed={!project} onClick={() => focus("")}>
            <Layers size={16} />
            All projects <small>{items.length}</small>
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
            <p role="status">Loading history…</p>
          ) : failed ? (
            <button onClick={() => setRequest({ ...request })}>History unavailable. Retry</button>
          ) : before ? (
            <button onClick={() => setRequest({ cursor: before })}>Load earlier messages</button>
          ) : null}
          {unsaved && <p>Storage unavailable. Changes last until you close this view.</p>}
        </nav>
        <main>
          {!shown.length ? (
            <p>
              {loading
                ? "Loading…"
                : failed
                  ? "Could not read history."
                  : before
                    ? "No matches in the loaded messages. Try loading earlier messages."
                    : "No matching messages."}
            </p>
          ) : list ? (
            <table>
              <thead>
                <tr>
                  <th>Sent</th>
                  <th>Project</th>
                  <th>Message</th>
                  <th>Done</th>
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
                          aria-label={"Done: " + headline(item.text)}
                          checked={mark?.done ?? false}
                          onChange={() => toggle(item.id, "done")}
                        />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          ) : !layout ? (
            <p>Arranging messages…</p>
          ) : (
            <div
              className="ia-grid"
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
                    title={item.project + " · " + headline(item.text)}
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
                      <Check aria-label="Done" />
                    ) : mark?.pinned ? (
                      <Pin aria-label="Pinned" />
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
            <button aria-label="Close message" onClick={() => setSelected("")}>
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
              {current.mark?.pinned ? "Unpin" : "Pin"}
            </button>
            <button
              aria-pressed={current.mark?.done ?? false}
              onClick={() => toggle(selected, "done")}
            >
              <Check size={15} />
              {current.mark?.done ? "Reopen" : "Mark done"}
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
              Open thread <ArrowUpRight size={15} />
            </button>
          </aside>
        )}
      </div>
      <footer>
        <button
          aria-label={playing ? "Pause" : "Play"}
          disabled={!end}
          onClick={() => {
            if (!playing && position === end) setIndex(0);
            setPlaying(!playing);
          }}
        >
          {playing ? <Pause size={17} /> : <Play size={17} />}
        </button>
        <span>{cutoff ?? "No dates"}</span>
        <div>
          <div className="ia-histogram">
            {days.map(([d, n], i) => (
              <i
                key={d}
                title={d + " · " + n}
                style={{
                  height: Math.max(7, (100 * n) / maxDay) + "%",
                  opacity: i <= position ? 1 : 0.23,
                }}
              />
            ))}
          </div>
          <input
            type="range"
            aria-label="Show messages through"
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
          Latest
        </button>
      </footer>
    </dialog>,
    document.body,
  );
}
