import { expect, it } from "vite-plus/test";
import { projectStyle, snoozeUntil, isSnoozed } from "./model";
it("uses stable project colors and glyphs", () => {
  expect(projectStyle("Tools")).toEqual(projectStyle("Tools"));
  expect(projectStyle("Tools")).not.toEqual(projectStyle("Docs"));
});
it("restores the card exactly two hours later", () => {
  const until = snoozeUntil(500);
  expect(until).toBe(7200500);
  expect(isSnoozed(until, until - 1)).toBe(true);
  expect(isSnoozed(until, until)).toBe(false);
  expect(isSnoozed("broken", 0)).toBe(false);
});
