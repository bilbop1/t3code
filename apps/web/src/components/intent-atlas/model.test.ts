import { it, expect } from "vite-plus/test";
import { assignment, shuffleSnap } from "./shuffleSnap";
import { readMark, writeMark, through, day } from "./model";

it("solves a non-greedy assignment exactly", () => {
  expect(
    assignment([
      [4, 1, 3],
      [2, 0, 5],
      [3, 2, 2],
    ]),
  ).toEqual([1, 0, 2]);
});
it.each([0, 1, 3, 17, 131, 503])("assigns all %i points to distinct bounded cells", (n) => {
  const { slots, columns, rows } = shuffleSnap(
    Array.from({ length: n }, () => ({ text: "same topic", projectId: "one" })),
  );
  expect(slots).toHaveLength(n);
  expect(new Set(slots).size).toBe(n);
  expect(slots.every((x) => Number.isInteger(x) && x >= 0 && x < columns * rows)).toBe(true);
});
it("clusters related wording within one project better than a seeded random layout", () => {
  const docs = Array.from({ length: 120 }, (_, i) => ({
    projectId: "workspace",
    text:
      ["orchard apple harvest", "engine vehicle throttle", "recipe bread flour"][i % 3] + " " + i,
  }));
  const { columns, slots } = shuffleSnap(docs);
  function mean(layout: number[]) {
    let sum = 0,
      count = 0;
    for (let i = 0; i < layout.length; i++)
      for (let j = i + 3; j < layout.length; j += 3) {
        const a = layout[i]!,
          b = layout[j]!;
        sum += Math.hypot(
          (a % columns) - (b % columns),
          Math.floor(a / columns) - Math.floor(b / columns),
        );
        count++;
      }
    return sum / count;
  }
  let seed = 137;
  const random = Array.from(slots);
  for (let i = random.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [random[i], random[j]] = [random[j]!, random[i]!];
  }
  expect(mean(slots)).toBeLessThan(mean(random) * 0.7);
});
it("includes every message on the scrubbed day and hides future days", () => {
  const cutoff = day("2026-06-14T08:00:00");
  expect(through("2026-06-14T23:59:59", cutoff)).toBe(true);
  expect(through("2026-06-15T00:00:00", cutoff)).toBe(false);
});
it("persists only explicit marks and supports undo", () => {
  const data = new Map<string, string>();
  const storage = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => data.set(k, v),
    removeItem: (k: string) => data.delete(k),
  };
  writeMark(storage, "a", { done: true, pinned: false });
  expect(readMark(storage, "a").done).toBe(true);
  expect(readMark(storage, "b").done).toBe(false);
  writeMark(storage, "a", { done: false, pinned: true });
  expect(readMark(storage, "a")).toEqual({ done: false, pinned: true });
  writeMark(storage, "a", { done: false, pinned: false });
  expect(data.size).toBe(0);
});
