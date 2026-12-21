export type Marks = { done: boolean; pinned: boolean };
export function readMark(storage: Pick<Storage, "getItem">, key: string): Marks {
  try {
    const value: unknown = JSON.parse(storage.getItem(key) ?? "null");
    if (value && typeof value === "object")
      return {
        done: "done" in value && value.done === true,
        pinned: "pinned" in value && value.pinned === true,
      };
  } catch {
    /* Storage may be disabled. */
  }
  return { done: false, pinned: false };
}
export function writeMark(
  storage: Pick<Storage, "setItem" | "removeItem">,
  key: string,
  marks: Marks,
) {
  if (marks.done || marks.pinned) storage.setItem(key, JSON.stringify(marks));
  else storage.removeItem(key);
}
export function day(date: string) {
  const d = new Date(date);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
export function through(date: string, cutoff: string | undefined) {
  return !cutoff || day(date) <= cutoff;
}
export function headline(text: string) {
  const line = text.trim().split("\n", 1)[0] ?? "";
  return line.length > 80 ? line.slice(0, 79) + "…" : line;
}
