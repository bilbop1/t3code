import { safeDockUrl, type DockCards } from "@t3tools/contracts";

type Row = Record<string, unknown>;
const rows = (value: unknown): Row[] =>
  Array.isArray(value)
    ? value.filter(
        (item): item is Row => item !== null && typeof item === "object" && !Array.isArray(item),
      )
    : [];
const text = (field: unknown) => (typeof field === "string" ? field.trim() : "");

function group(row: Row): DockCards[number]["group"] {
  const topic = [row.category, row.bucket, row.title].join(" ");
  if (
    row.deadline_at ||
    row.deadline_note ||
    /money|deadline|billing|payout|payment|invoice|renewal|expir/i.test(topic)
  )
    return "Money & Deadlines";
  if (/publish|ship|release|upload|ready.to.post/i.test(topic)) return "Ready to Ship";
  return "Quick Unlocks";
}

export function readCards(source: unknown): DockCards {
  const ledger = rows([source])[0];
  if (!ledger || ledger.ok === false) return [];
  const all = rows(ledger.blockers);
  const closed = new Set(
    all.filter((r) => /^(closed|done|resolved)$/i.test(text(r.status))).map((r) => text(r.id)),
  );
  const cards: DockCards[number][] = [];
  const seen = new Set<string>();
  function add(row: Row, waiting: boolean) {
    const id = text(row.id),
      title = text(row.title);
    if (
      !id ||
      !title ||
      seen.has(id) ||
      (text(row.status) && !/^(open|ready|waiting|blocked|queued)$/i.test(text(row.status)))
    )
      return;
    seen.add(id);
    const links = rows(row.actions);
    if (!links.length) links.push({ label: row.action_label, url: row.action_url });
    const actions = waiting
      ? []
      : links.flatMap((link) => {
          const url = safeDockUrl(text(link.url));
          return url ? [{ label: text(link.label) || "Open", url }] : [];
        });
    cards.push({
      id,
      title,
      waiting,
      project: text(row.project) || text(row.target) || text(row.bucket) || "Workspace",
      group: group(row),
      actions,
    });
  }
  if (Array.isArray(ledger.ready_frontier)) {
    for (const row of rows(ledger.ready_frontier))
      add(row, /^(waiting|blocked|queued)$/i.test(text(row.status)));
    for (const row of rows(ledger.queued_behind)) add(row, true);
  } else {
    for (const row of all)
      add(
        row,
        /^(waiting|blocked|queued)$/i.test(text(row.status)) ||
          (row.requires != null &&
            (!Array.isArray(row.requires) ||
              row.requires.some((id: unknown) => !closed.has(text(id))))),
      );
  }
  return cards;
}
