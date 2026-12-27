import { assert, describe, it } from "@effect/vitest";
import type {
  DesktopDictationHoldRelease,
  DesktopDictationHoldStart,
} from "@t3tools/contracts/ipc";
import { vi } from "vite-plus/test";

import {
  DICTATION_BLUR_SETTLE_MS,
  DICTATION_UNFOCUSED_POLL_MS,
  makeDictationKeyHoldController,
  matchesDictationKeyRelease,
  watchWindowsDictationHold,
  windowsVirtualKeysForCode,
} from "./DictationKeyHold.ts";
import { macVirtualKeysForCode, watchMacDictationHold } from "./MacKeyHold.ts";

const hold = (overrides: Partial<DesktopDictationHoldStart> = {}): DesktopDictationHoldStart => ({
  generation: 1,
  code: "KeyD",
  key: "D",
  modifiers: ["Control", "Shift"],
  ...overrides,
});

describe("DictationKeyHold", () => {
  it("matches keyUp for the held key or any chord modifier, ignoring keyDown and unrelated keys", () => {
    const active = hold();
    assert.equal(
      matchesDictationKeyRelease({ type: "keyDown", key: "D", code: "KeyD" }, active),
      false,
    );
    assert.equal(
      matchesDictationKeyRelease({ type: "keyUp", key: "Escape", code: "Escape" }, active),
      false,
    );
    assert.equal(
      matchesDictationKeyRelease({ type: "keyUp", key: "Alt", code: "AltLeft" }, active),
      false,
    );
    assert.equal(
      matchesDictationKeyRelease({ type: "keyUp", key: "d", code: "KeyD" }, active),
      true,
    );
    assert.equal(
      matchesDictationKeyRelease({ type: "keyUp", key: "Control", code: "ControlLeft" }, active),
      true,
    );
    assert.equal(
      matchesDictationKeyRelease({ type: "keyUp", key: "Shift", code: "ShiftRight" }, active),
      true,
    );
    assert.equal(
      matchesDictationKeyRelease(
        { type: "keyUp", key: "Meta", code: "MetaLeft" },
        hold({ modifiers: ["Meta", "Shift"] }),
      ),
      true,
    );
  });

  it("keeps the hold alive when focus moves between app windows and ends it on keyUp", () => {
    vi.useFakeTimers();
    try {
      let focused = true;
      const events: DesktopDictationHoldRelease[] = [];
      const controller = makeDictationKeyHoldController({
        isAnyAppWindowFocused: () => focused,
        watchUnfocusedHold: () => Promise.resolve(null),
        notify: (event) => events.push(event),
      });

      controller.start(hold({ generation: 3 }));
      // Switching from main window to a pop-out briefly blurs the old window before the new one focuses.
      focused = false;
      controller.onAppWindowBlur();
      focused = true;
      controller.onAppWindowFocus();
      vi.advanceTimersByTime(DICTATION_BLUR_SETTLE_MS * 3);
      assert.deepEqual(events, []);

      // Unrelated keyUp inside an embedded pane does not end the hold.
      controller.onBeforeInput({ type: "keyUp", key: "Tab", code: "Tab" });
      assert.deepEqual(events, []);

      // Real key release inside a webview / pop-out ends the hold immediately.
      controller.onBeforeInput({ type: "keyUp", key: "d", code: "KeyD" });
      assert.deepEqual(events, [{ generation: 3, reason: "keyup" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("polls Windows physical key state across OS blur and releases when the chord is released", async () => {
    vi.useFakeTimers();
    try {
      const pressed = new Set<number>([0x44, 0x11, 0x10]); // D, Ctrl, Shift
      const focused = false;
      const events: DesktopDictationHoldRelease[] = [];
      const controller = makeDictationKeyHoldController({
        isAnyAppWindowFocused: () => focused,
        watchUnfocusedHold: (active) =>
          watchWindowsDictationHold(active, async () => ({
            isKeyDown: (vk) => pressed.has(vk),
          })),
        notify: (event) => events.push(event),
      });

      assert.deepEqual(windowsVirtualKeysForCode("KeyD"), [0x44]);
      assert.deepEqual(windowsVirtualKeysForCode("F12"), [0x7b]);

      controller.start(hold({ generation: 4 }));
      await Promise.resolve();
      await Promise.resolve();

      vi.advanceTimersByTime(DICTATION_UNFOCUSED_POLL_MS * 3);
      assert.deepEqual(events, []);

      // Releasing the key while outside T3 stops recording on the next poll.
      pressed.delete(0x44);
      vi.advanceTimersByTime(DICTATION_UNFOCUSED_POLL_MS);
      assert.deepEqual(events, [{ generation: 4, reason: "keyup" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("polls macOS CoreGraphics key state across OS blur and releases when a chord modifier lifts", async () => {
    vi.useFakeTimers();
    try {
      const pressed = new Set<number>([0x02, 0x37, 0x38]); // kVK_ANSI_D, CommandLeft, ShiftLeft
      let focused = true;
      const events: DesktopDictationHoldRelease[] = [];
      const controller = makeDictationKeyHoldController({
        isAnyAppWindowFocused: () => focused,
        watchUnfocusedHold: (active) =>
          watchMacDictationHold(active, async () => ({
            isDown: (keyCode) => pressed.has(keyCode),
          })),
        notify: (event) => events.push(event),
      });

      assert.deepEqual(macVirtualKeysForCode("KeyD"), [0x02]);
      assert.deepEqual(macVirtualKeysForCode("Space"), [0x31]);

      controller.start(hold({ generation: 5, modifiers: ["Meta", "Shift"] }));
      focused = false;
      controller.onAppWindowBlur();
      vi.advanceTimersByTime(DICTATION_BLUR_SETTLE_MS);
      await Promise.resolve();
      await Promise.resolve();

      vi.advanceTimersByTime(DICTATION_UNFOCUSED_POLL_MS * 2);
      assert.deepEqual(events, []);

      // Releasing Command ends the hold cleanly even if macOS omitted the letter keyUp.
      pressed.delete(0x37);
      vi.advanceTimersByTime(DICTATION_UNFOCUSED_POLL_MS);
      assert.deepEqual(events, [{ generation: 5, reason: "keyup" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("immediately releases on true OS blur when OS polling is unavailable so dictation never gets stuck", async () => {
    vi.useFakeTimers();
    try {
      let focused = true;
      const events: DesktopDictationHoldRelease[] = [];
      const controller = makeDictationKeyHoldController({
        isAnyAppWindowFocused: () => focused,
        watchUnfocusedHold: () => Promise.resolve(null),
        notify: (event) => events.push(event),
      });

      controller.start(hold({ generation: 6 }));
      focused = false;
      controller.onAppWindowBlur();
      vi.advanceTimersByTime(DICTATION_BLUR_SETTLE_MS);
      await Promise.resolve();
      await Promise.resolve();

      assert.deepEqual(events, [{ generation: 6, reason: "blur" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("releases immediately if the key was released just as focus returned to the app", async () => {
    vi.useFakeTimers();
    try {
      const pressed = new Set<number>([0x44, 0x11, 0x10]);
      let focused = false;
      const events: DesktopDictationHoldRelease[] = [];
      const controller = makeDictationKeyHoldController({
        isAnyAppWindowFocused: () => focused,
        watchUnfocusedHold: (active) =>
          watchWindowsDictationHold(active, async () => ({
            isKeyDown: (vk) => pressed.has(vk),
          })),
        notify: (event) => events.push(event),
      });

      controller.start(hold({ generation: 7 }));
      await Promise.resolve();
      await Promise.resolve();
      assert.deepEqual(events, []);

      pressed.delete(0x44);
      focused = true;
      controller.onAppWindowFocus();
      assert.deepEqual(events, [{ generation: 7, reason: "keyup" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores stale stop calls from earlier generations", () => {
    const events: DesktopDictationHoldRelease[] = [];
    const controller = makeDictationKeyHoldController({
      isAnyAppWindowFocused: () => true,
      notify: (event) => events.push(event),
    });

    controller.start(hold({ generation: 1 }));
    controller.start(hold({ generation: 2 }));
    controller.stop(1);
    controller.onBeforeInput({ type: "keyUp", key: "d", code: "KeyD" });
    assert.deepEqual(events, [{ generation: 2, reason: "keyup" }]);
  });
});
