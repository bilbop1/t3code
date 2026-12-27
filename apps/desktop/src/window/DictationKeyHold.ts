// oxlint-disable effecttsgo/global-timers -- Synchronous before-input-event and BrowserWindow focus/blur coordinator; timers run outside any Effect runtime.

import type {
  DesktopDictationHoldModifier,
  DesktopDictationHoldRelease,
  DesktopDictationHoldStart,
} from "@t3tools/contracts/ipc";

import {
  loadWindowsForegroundApi,
  type WindowsForegroundApi,
} from "../electron/WindowsForeground.ts";
import { watchMacDictationHold } from "./MacKeyHold.ts";

export const DICTATION_BLUR_SETTLE_MS = 50;
export const DICTATION_UNFOCUSED_POLL_MS = 50;

export interface DictationHoldKeyInput {
  readonly type: string;
  readonly key: string;
  readonly code: string;
}

const CODE_TO_MODIFIER: Record<string, DesktopDictationHoldModifier> = {
  AltLeft: "Alt",
  AltRight: "Alt",
  ControlLeft: "Control",
  ControlRight: "Control",
  MetaLeft: "Meta",
  MetaRight: "Meta",
  ShiftLeft: "Shift",
  ShiftRight: "Shift",
};

const KEY_TO_MODIFIER: Record<string, DesktopDictationHoldModifier> = {
  Alt: "Alt",
  AltGraph: "Alt",
  Control: "Control",
  Meta: "Meta",
  OS: "Meta",
  Shift: "Shift",
};

const WINDOWS_MODIFIER_VIRTUAL_KEYS: Record<DesktopDictationHoldModifier, readonly number[]> = {
  Alt: [0x12],
  Control: [0x11],
  Meta: [0x5b, 0x5c],
  Shift: [0x10],
};

const WINDOWS_CODE_VIRTUAL_KEYS: Record<string, readonly number[]> = {
  Backspace: [0x08],
  Tab: [0x09],
  Enter: [0x0d],
  NumpadEnter: [0x0d],
  ShiftLeft: [0xa0],
  ShiftRight: [0xa1],
  Shift: [0x10],
  ControlLeft: [0xa2],
  ControlRight: [0xa3],
  Control: [0x11],
  AltLeft: [0xa4],
  AltRight: [0xa5],
  Alt: [0x12],
  CapsLock: [0x14],
  Escape: [0x1b],
  Space: [0x20],
  PageUp: [0x21],
  PageDown: [0x22],
  End: [0x23],
  Home: [0x24],
  ArrowLeft: [0x25],
  ArrowUp: [0x26],
  ArrowRight: [0x27],
  ArrowDown: [0x28],
  Insert: [0x2d],
  Delete: [0x2e],
  MetaLeft: [0x5b],
  MetaRight: [0x5c],
  Meta: [0x5b, 0x5c],
  Numpad0: [0x60],
  Numpad1: [0x61],
  Numpad2: [0x62],
  Numpad3: [0x63],
  Numpad4: [0x64],
  Numpad5: [0x65],
  Numpad6: [0x66],
  Numpad7: [0x67],
  Numpad8: [0x68],
  Numpad9: [0x69],
  NumpadMultiply: [0x6a],
  NumpadAdd: [0x6b],
  NumpadSubtract: [0x6d],
  NumpadDecimal: [0x6e],
  NumpadDivide: [0x6f],
  Semicolon: [0xba],
  Equal: [0xbb],
  Comma: [0xbc],
  Minus: [0xbd],
  Period: [0xbe],
  Slash: [0xbf],
  Backquote: [0xc0],
  BracketLeft: [0xdb],
  Backslash: [0xdc],
  BracketRight: [0xdd],
  Quote: [0xde],
};

export function windowsVirtualKeysForCode(code: string): readonly number[] | null {
  const direct = WINDOWS_CODE_VIRTUAL_KEYS[code];
  if (direct !== undefined) return direct;
  if (/^Key([A-Z])$/u.test(code)) return [code.charCodeAt(3)];
  if (/^Digit([0-9])$/u.test(code)) return [code.charCodeAt(5)];
  const fnMatch = /^F([1-9]|1\d|2[0-4])$/u.exec(code);
  if (fnMatch !== null) return [0x6f + Number(fnMatch[1])];
  return null;
}

export function windowsVirtualKeysForModifier(
  modifier: DesktopDictationHoldModifier,
): readonly number[] {
  return WINDOWS_MODIFIER_VIRTUAL_KEYS[modifier];
}

export async function watchWindowsDictationHold(
  hold: Pick<DesktopDictationHoldStart, "code" | "modifiers">,
  loadApi: () => Promise<Pick<WindowsForegroundApi, "isKeyDown">> = loadWindowsForegroundApi,
): Promise<(() => boolean) | null> {
  const codeKeys = windowsVirtualKeysForCode(hold.code);
  if (codeKeys === null) return null;
  const modifierGroups = hold.modifiers.map(windowsVirtualKeysForModifier);
  try {
    const api = await loadApi();
    return () =>
      codeKeys.some(api.isKeyDown) && modifierGroups.every((group) => group.some(api.isKeyDown));
  } catch {
    return null;
  }
}

export function createOsDictationHoldWatcher(
  platform: NodeJS.Platform,
): (hold: DesktopDictationHoldStart) => Promise<(() => boolean) | null> {
  if (platform === "win32") return (hold) => watchWindowsDictationHold(hold);
  if (platform === "darwin") return (hold) => watchMacDictationHold(hold);
  return () => Promise.resolve(null);
}

export function matchesDictationKeyRelease(
  input: DictationHoldKeyInput,
  hold: Pick<DesktopDictationHoldStart, "code" | "modifiers">,
): boolean {
  if (input.type !== "keyUp") return false;
  if ((input.code || input.key) === hold.code || input.key === hold.code) return true;
  const modifier = CODE_TO_MODIFIER[input.code] ?? KEY_TO_MODIFIER[input.key];
  return modifier !== undefined && hold.modifiers.includes(modifier);
}

export interface DictationKeyHoldControllerOptions {
  readonly isAnyAppWindowFocused: () => boolean;
  readonly watchUnfocusedHold?: (
    hold: DesktopDictationHoldStart,
  ) => Promise<(() => boolean) | null>;
  readonly notify: (event: DesktopDictationHoldRelease) => void;
}

export interface DictationKeyHoldController {
  readonly start: (hold: DesktopDictationHoldStart) => void;
  readonly stop: (generation: number) => void;
  readonly onBeforeInput: (input: DictationHoldKeyInput) => void;
  readonly onAppWindowBlur: () => void;
  readonly onAppWindowFocus: () => void;
  readonly dispose: () => void;
}

export function makeDictationKeyHoldController(
  options: DictationKeyHoldControllerOptions,
): DictationKeyHoldController {
  let activeHold: DesktopDictationHoldStart | null = null;
  let blurSettleTimer: NodeJS.Timeout | undefined;
  let pollTimer: NodeJS.Timeout | undefined;
  let pollCheck: (() => boolean) | null = null;
  let unfocusedWatchGeneration: number | null = null;

  const clearBlurSettle = () => {
    if (blurSettleTimer !== undefined) {
      clearTimeout(blurSettleTimer);
      blurSettleTimer = undefined;
    }
  };

  const clearPoll = () => {
    if (pollTimer !== undefined) {
      clearInterval(pollTimer);
      pollTimer = undefined;
    }
    pollCheck = null;
    unfocusedWatchGeneration = null;
  };

  const clearAll = () => {
    activeHold = null;
    clearBlurSettle();
    clearPoll();
  };

  const emitRelease = (generation: number, reason: DesktopDictationHoldRelease["reason"]) => {
    if (activeHold?.generation !== generation) return;
    clearAll();
    options.notify({ generation, reason });
  };

  const startUnfocusedWatch = (hold: DesktopDictationHoldStart) => {
    if (activeHold?.generation !== hold.generation) return;
    if (unfocusedWatchGeneration === hold.generation) return;
    unfocusedWatchGeneration = hold.generation;

    if (!options.watchUnfocusedHold) {
      emitRelease(hold.generation, "blur");
      return;
    }

    void options.watchUnfocusedHold(hold).then(
      (isStillHeld) => {
        if (activeHold?.generation !== hold.generation) return;
        if (options.isAnyAppWindowFocused()) {
          clearPoll();
          return;
        }
        if (isStillHeld === null || !isStillHeld()) {
          emitRelease(hold.generation, "blur");
          return;
        }
        pollCheck = isStillHeld;
        pollTimer = setInterval(() => {
          if (activeHold?.generation !== hold.generation) {
            clearPoll();
            return;
          }
          if (options.isAnyAppWindowFocused()) {
            const releasedAtFocus = !isStillHeld();
            clearPoll();
            if (releasedAtFocus) emitRelease(hold.generation, "keyup");
            return;
          }
          if (!isStillHeld()) {
            emitRelease(hold.generation, "keyup");
          }
        }, DICTATION_UNFOCUSED_POLL_MS);
      },
      () => {
        emitRelease(hold.generation, "blur");
      },
    );
  };

  return {
    start(hold) {
      clearAll();
      activeHold = hold;
      if (!options.isAnyAppWindowFocused()) {
        startUnfocusedWatch(hold);
      }
    },

    stop(generation) {
      if (activeHold?.generation !== generation) return;
      clearAll();
    },

    onBeforeInput(input) {
      const hold = activeHold;
      if (!hold || !matchesDictationKeyRelease(input, hold)) return;
      emitRelease(hold.generation, "keyup");
    },

    onAppWindowBlur() {
      const hold = activeHold;
      if (!hold || blurSettleTimer !== undefined) return;
      blurSettleTimer = setTimeout(() => {
        blurSettleTimer = undefined;
        if (activeHold?.generation !== hold.generation) return;
        if (options.isAnyAppWindowFocused()) return;
        startUnfocusedWatch(hold);
      }, DICTATION_BLUR_SETTLE_MS);
    },

    onAppWindowFocus() {
      clearBlurSettle();
      const hold = activeHold;
      const check = pollCheck;
      clearPoll();
      if (hold && check && !check()) {
        emitRelease(hold.generation, "keyup");
      }
    },

    dispose() {
      clearAll();
    },
  };
}
