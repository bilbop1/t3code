// ShuffleSnap (arXiv:2612.06808). Each window is solved exactly. The global
// assignment is approximate. Indices are stable across playback and filtering.
type Document = { text: string; projectId: string };
type Sparse = Map<string, number>;

function vectors(items: readonly Document[]) {
  const frequencies: Sparse = new Map();
  const documents = items.map((item) => {
    const counts: Sparse = new Map();
    for (const term of item.text
      .slice(0, 4096)
      .toLowerCase()
      .match(/[\p{L}\p{N}_]+/gu) ?? []) {
      if (term.length > 1) counts.set(term, (counts.get(term) ?? 0) + 1);
    }
    for (const term of counts.keys()) frequencies.set(term, (frequencies.get(term) ?? 0) + 1);
    return counts;
  });
  return documents.map((doc, i) => {
    let norm = 0;
    for (const [term, n] of doc) {
      const weight =
        (1 + Math.log(n)) * Math.log((1 + items.length) / (1 + (frequencies.get(term) ?? 0)));
      doc.set(term, weight);
      norm += weight * weight;
    }
    for (const [term, w] of doc) doc.set(term, w / (Math.sqrt(norm) || 1));
    doc.set("@" + items[i]!.projectId, 0.85);
    return doc;
  });
}

// Power iteration on the centered cosine kernel, without a dense n x n matrix.
function axis(docs: Sparse[], previous?: number[]) {
  let v = docs.map((_, i) => Math.sin((i + 1) * (previous ? 2.17 : 1.23)));
  for (let step = 0; step < 14; step++) {
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    const sum: Sparse = new Map();
    for (const [i, d] of docs.entries()) {
      for (const [k, w] of d) sum.set(k, (sum.get(k) ?? 0) + w * (v[i]! - mean));
    }
    const next = docs.map((d) => {
      let dot = 0;
      for (const [k, w] of d) dot += w * (sum.get(k) ?? 0);
      return dot;
    });
    const center = next.reduce((a, b) => a + b, 0) / next.length;
    const overlap = previous ? next.reduce((a, b, i) => a + (b - center) * previous[i]!, 0) : 0;
    const residual = next.map((n, i) => n - center - overlap * (previous?.[i] ?? 0));
    const length = Math.sqrt(residual.reduce((a, b) => a + b * b, 0));
    if (length < 1e-10) return docs.map(() => 0);
    v = residual.map((n) => n / length);
  }
  return v;
}

// Shortest augmenting paths with row/column potentials (Hungarian method).
export function assignment(cost: number[][]) {
  const n = cost.length;
  const u = new Float64Array(n + 1),
    v = new Float64Array(n + 1);
  const matched = new Int32Array(n + 1),
    from = new Int32Array(n + 1);
  for (let row = 1; row <= n; row++) {
    matched[0] = row;
    const slack = new Float64Array(n + 1).fill(Infinity),
      seen = new Uint8Array(n + 1);
    let col = 0;
    do {
      seen[col] = 1;
      const r = matched[col]!;
      let delta = Infinity,
        next = 0;
      for (let c = 1; c <= n; c++) {
        if (seen[c]) continue;
        const d = cost[r - 1]![c - 1]! - u[r]! - v[c]!;
        if (d < slack[c]!) {
          slack[c] = d;
          from[c] = col;
        }
        if (slack[c]! < delta) {
          delta = slack[c]!;
          next = c;
        }
      }
      for (let c = 0; c <= n; c++) {
        if (seen[c]) {
          const i = matched[c]!;
          u[i] = u[i]! + delta;
          v[c] = v[c]! - delta;
        } else slack[c] = slack[c]! - delta;
      }
      col = next;
    } while (matched[col]);
    do {
      const prev = from[col]!;
      matched[col] = matched[prev]!;
      col = prev;
    } while (col);
  }
  return Array.from(matched.slice(1), (row) => row - 1);
}

export function shuffleSnap(items: readonly Document[]) {
  const n = items.length;
  const columns = Math.max(1, Math.min(n, Math.ceil(Math.sqrt(n * 1.75))));
  const rows = Math.max(1, Math.ceil(n / columns));
  if (!n) return { columns, rows, slots: [] as number[] };
  const docs = vectors(items);
  const x = axis(docs),
    y = axis(docs, x);
  function scale(values: number[], size: number) {
    const low = values.reduce((a, b) => Math.min(a, b)),
      high = values.reduce((a, b) => Math.max(a, b));
    return values.map((z) => (size - 1) * (high === low ? 0.5 : (z - low) / (high - low)));
  }
  const tx = scale(x, columns),
    ty = scale(y, rows);
  const grid = Array.from({ length: columns * rows }, (_, i) => (i < n ? i : -1));
  function solve(cells: number[]) {
    if (cells.length < 2) return;
    const ids = cells.map((c) => grid[c]!);
    const cost = ids.map((id) =>
      cells.map((c) =>
        id < 0 ? 0 : ((c % columns) - tx[id]!) ** 2 + (Math.floor(c / columns) - ty[id]!) ** 2,
      ),
    );
    const best = assignment(cost);
    for (const [j, c] of cells.entries()) grid[c] = ids[best[j]!]!;
  }
  // Partition by both stride residues. Offset the second partition by half
  // a window so points can cross seams without ever sharing a slot.
  for (let cycle = 0; cycle < 3; cycle++) {
    for (let s = 2 ** Math.max(0, Math.floor(Math.log2(columns / 3))); s >= 1; s /= 2) {
      for (const offset of [0, 2 * s]) {
        const windows = new Map<number, number[]>();
        for (let c = 0; c < grid.length; c++) {
          const a = c % columns,
            b = Math.floor(c / columns);
          const wx = Math.floor((a + offset) / (4 * s)) * s + (a % s);
          const wy = Math.floor((b + offset) / (4 * s)) * s + (b % s);
          const key = wy * (columns + 2 * s) + wx;
          const cells = windows.get(key) ?? [];
          cells.push(c);
          windows.set(key, cells);
        }
        for (const cells of windows.values()) solve(cells);
      }
    }
  }
  const slots: number[] = [];
  for (const [slot, id] of grid.entries()) if (id >= 0) slots[id] = slot;
  return { columns, rows, slots };
}
