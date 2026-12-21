import { describe, expect, it } from "vite-plus/test";
import { safeDockUrl } from "@t3tools/contracts";
import { readCards } from "./ledger.ts";

describe("local ledger", () => {
  it("groups decisions and withholds links until all prerequisites close", () => {
    const action_url = "https://example.org";
    const cards = readCards({
      blockers: [
        { id: "a", title: "Invoice", action_url },
        { id: "b", title: "Publish", requires: ["a"], action_url },
        { id: "c", title: "Review", requires: ["d"] },
        { id: "d", title: "Old", status: "closed" },
      ],
    });
    expect(cards.map((c) => [c.group, c.waiting, c.actions.length])).toEqual([
      ["Money & Deadlines", false, 1],
      ["Ready to Ship", true, 0],
      ["Quick Unlocks", false, 0],
    ]);
  });
  it("reads both frontier lists without leaking extra fields", () => {
    const row = {
      title: "Check files",
      id: "1",
      details: "private",
      actions: [{ label: "Show", url: "file:///tmp/report.pdf" }],
    };
    const cards = readCards({ ready_frontier: [row], queued_behind: [{ ...row, id: "2" }] });
    expect(cards[0]?.actions).toEqual(row.actions);
    expect(cards[0]).not.toHaveProperty("details");
    expect(cards[1]?.actions).toEqual([]);
  });
  it.each([
    null,
    {},
    { ok: false, ready_frontier: [{ id: "1", title: "Check" }] },
    { blockers: [null] },
  ])("hides unavailable input %j", (input) => expect(readCards(input)).toEqual([]));
  it.each([
    "javascript:alert(1)",
    "data:text/html,hi",
    "file://host/share",
    "file:////host/share",
    "file:///%5chost",
    "https://invalid@localhost/",
    "/relative",
    "file:///a%00",
  ])("blocks %s", (value) => expect(safeDockUrl(value)).toBeNull());
  it.each(["http://example.org/", "https://example.org/", "file:///tmp/a%20b"])(
    "allows %s",
    (value) => expect(safeDockUrl(value)).toBe(value),
  );
});
