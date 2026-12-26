import { expect, it } from "vite-plus/test";

import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  dockMachines,
  dockMediaSource,
  formatDockDuration,
  layoutDockCards,
  snoozeUntil,
} from "./needsYou.ts";

it("asks the host to sign a file, and skips loopback addresses on another device", () => {
  expect(dockMediaSource("file:///F:/out/final%20cut.mp4", false)).toEqual({
    kind: "file",
    resource: { _tag: "draft-workspace-file", cwd: "F:/out/", path: "F:/out/final cut.mp4" },
  });
  expect(dockMediaSource("file:///home/user/a.mp4", false)).toMatchObject({
    resource: { cwd: "/home/user/", path: "/home/user/a.mp4" },
  });
  const loopback = "http://127.0.0.1:4178/a.mp4";
  expect(dockMediaSource(loopback, false)).toBeNull();
  expect(dockMediaSource(loopback, true)).toEqual({ kind: "url", url: loopback });
  expect(dockMediaSource("http://100.64.0.1:4178/a.mp4", false)?.kind).toBe("url");
  expect(dockMediaSource("javascript:alert(1)", true)).toBeNull();
});

it("returns a snoozed card exactly two hours later", () => {
  const card = {
    id: "a",
    title: "Review",
    project: "Studio",
    group: "Ready to Ship",
    waiting: false,
    actions: [],
  } as const;
  const until = snoozeUntil(500);
  expect(layoutDockCards([card], () => until, until - 1)).toMatchObject({
    openCount: 0,
    snoozed: [card],
  });
  expect(layoutDockCards([card], () => until, until)).toMatchObject({
    openCount: 1,
    groups: [{ group: "Ready to Ship", items: [card] }],
  });
});

it.each([
  [9.6, "0:10"],
  [65, "1:05"],
  [3723, "1:02:03"],
])("formats %s seconds as %s", (seconds, label) => {
  expect(formatDockDuration(seconds)).toBe(label);
});

it("lists every machine with cards, this one first and the others by name", () => {
  const machine = (id: string, label: string, needsYou: boolean) =>
    [
      EnvironmentId.make(id),
      {
        environment: { label, capabilities: { repositoryIdentity: true, needsYou } },
      },
    ] as const;
  const configs = new Map([
    machine("b", "Tower", true),
    machine("a", "Desktop", true),
    machine("c", "Laptop", true),
    machine("d", "Idle", false),
  ]);
  expect(dockMachines(configs, EnvironmentId.make("c")).map(({ name }) => name)).toEqual([
    null,
    "Desktop",
    "Tower",
  ]);
  expect(dockMachines(configs, null).map(({ name }) => name)).toEqual([
    "Desktop",
    "Laptop",
    "Tower",
  ]);
});
