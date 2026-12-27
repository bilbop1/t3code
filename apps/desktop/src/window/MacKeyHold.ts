import type {
  DesktopDictationHoldModifier,
  DesktopDictationHoldStart,
} from "@t3tools/contracts/ipc";

// CGEventTypes.h: kCGEventSourceStateCombinedSessionState and kCGEventKeyUp.
const COMBINED_SESSION_STATE = 0;
const KEY_UP_EVENT = 11;
// HIToolbox/Events.h: every key that can type a letter, in any layout, has a virtual key code up to kVK_ANSI_Grave.
const LAST_TYPING_KEY_CODE = 0x32;

const MAC_MODIFIER_KEY_CODES: Record<DesktopDictationHoldModifier, readonly number[]> = {
  Alt: [0x3a, 0x3d],
  Control: [0x3b, 0x3e],
  Meta: [0x37, 0x36],
  Shift: [0x38, 0x3c],
};

// HIToolbox/Events.h physical ANSI key codes, matching DOM KeyboardEvent.code.
const MAC_CODE_KEY_CODES: Record<string, readonly number[]> = {
  KeyA: [0x00],
  KeyS: [0x01],
  KeyD: [0x02],
  KeyF: [0x03],
  KeyH: [0x04],
  KeyG: [0x05],
  KeyZ: [0x06],
  KeyX: [0x07],
  KeyC: [0x08],
  KeyV: [0x09],
  KeyB: [0x0b],
  KeyQ: [0x0c],
  KeyW: [0x0d],
  KeyE: [0x0e],
  KeyR: [0x0f],
  KeyY: [0x10],
  KeyT: [0x11],
  Digit1: [0x12],
  Digit2: [0x13],
  Digit3: [0x14],
  Digit4: [0x15],
  Digit6: [0x16],
  Digit5: [0x17],
  Equal: [0x18],
  Digit9: [0x19],
  Digit7: [0x1a],
  Minus: [0x1b],
  Digit8: [0x1c],
  Digit0: [0x1d],
  BracketRight: [0x1e],
  KeyO: [0x1f],
  KeyU: [0x20],
  BracketLeft: [0x21],
  KeyI: [0x22],
  KeyP: [0x23],
  Enter: [0x24],
  KeyL: [0x25],
  KeyJ: [0x26],
  Quote: [0x27],
  KeyK: [0x28],
  Semicolon: [0x29],
  Backslash: [0x2a],
  Comma: [0x2b],
  Slash: [0x2c],
  KeyN: [0x2d],
  KeyM: [0x2e],
  Period: [0x2f],
  Tab: [0x30],
  Space: [0x31],
  Backquote: [0x32],
  Backspace: [0x33],
  Escape: [0x35],
  MetaRight: [0x36],
  MetaLeft: [0x37],
  Meta: [0x37, 0x36],
  ShiftLeft: [0x38],
  CapsLock: [0x39],
  AltLeft: [0x3a],
  ControlLeft: [0x3b],
  ShiftRight: [0x3c],
  Shift: [0x38, 0x3c],
  AltRight: [0x3d],
  Alt: [0x3a, 0x3d],
  ControlRight: [0x3e],
  Control: [0x3b, 0x3e],
  F17: [0x40],
  NumpadDecimal: [0x41],
  NumpadMultiply: [0x43],
  NumpadAdd: [0x45],
  NumpadDivide: [0x4b],
  NumpadEnter: [0x4c],
  NumpadSubtract: [0x4e],
  F18: [0x4f],
  F19: [0x50],
  NumpadEqual: [0x51],
  Numpad0: [0x52],
  Numpad1: [0x53],
  Numpad2: [0x54],
  Numpad3: [0x55],
  Numpad4: [0x56],
  Numpad5: [0x57],
  Numpad6: [0x58],
  Numpad7: [0x59],
  F20: [0x5a],
  Numpad8: [0x5b],
  Numpad9: [0x5c],
  F5: [0x60],
  F6: [0x61],
  F7: [0x62],
  F3: [0x63],
  F8: [0x64],
  F9: [0x65],
  F11: [0x67],
  F13: [0x69],
  F16: [0x6a],
  F14: [0x6b],
  F10: [0x6d],
  F12: [0x6f],
  F15: [0x71],
  Home: [0x73],
  PageUp: [0x74],
  Delete: [0x75],
  F4: [0x76],
  End: [0x77],
  F2: [0x78],
  PageDown: [0x79],
  F1: [0x7a],
  ArrowLeft: [0x7b],
  ArrowRight: [0x7c],
  ArrowDown: [0x7d],
  ArrowUp: [0x7e],
};

export interface MacKeyboard {
  readonly isDown: (keyCode: number) => boolean;
  readonly releaseCount: () => number;
}

let macKeyboard: Promise<MacKeyboard> | undefined;

const loadMacKeyboard = (): Promise<MacKeyboard> =>
  (macKeyboard ??= import("ffi-rs").then(({ DataType, load, open }) => {
    const library = "t3-macos-core-graphics";
    open({ library, path: "/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics" });
    return {
      isDown: (keyCode) =>
        load({
          library,
          funcName: "CGEventSourceKeyState",
          retType: DataType.Boolean,
          paramsType: [DataType.I32, DataType.I32],
          paramsValue: [COMBINED_SESSION_STATE, keyCode],
        }),
      releaseCount: () =>
        load({
          library,
          funcName: "CGEventSourceCounterForEventType",
          retType: DataType.U32,
          paramsType: [DataType.I32, DataType.I32],
          paramsValue: [COMBINED_SESSION_STATE, KEY_UP_EVENT],
        }),
    };
  }));

export function macVirtualKeysForCode(code: string): readonly number[] | null {
  return MAC_CODE_KEY_CODES[code] ?? null;
}

export function macVirtualKeysForModifier(
  modifier: DesktopDictationHoldModifier,
): readonly number[] {
  return MAC_MODIFIER_KEY_CODES[modifier];
}

/**
 * Resolves a physical key-state checker for a dictation hold chord on macOS, or null when the
 * chord cannot be mapped or CoreGraphics cannot be loaded.
 */
export async function watchMacDictationHold(
  hold: Pick<DesktopDictationHoldStart, "code" | "modifiers">,
  loadKeyboard: () => Promise<Pick<MacKeyboard, "isDown">> = loadMacKeyboard,
): Promise<(() => boolean) | null> {
  const codeKeys = macVirtualKeysForCode(hold.code);
  if (codeKeys === null) return null;
  const modifierGroups = hold.modifiers.map(macVirtualKeysForModifier);
  try {
    const keyboard = await loadKeyboard();
    return () =>
      codeKeys.some(keyboard.isDown) &&
      modifierGroups.every((group) => group.some(keyboard.isDown));
  } catch {
    return null;
  }
}

/**
 * Call on a keydown. The returned check is true while the keys down at that moment have all stayed
 * down, including releases macOS never sends the app. It is false when the state cannot be read.
 */
export function watchMacKeyHold(): () => boolean {
  let isHeld = () => false;
  void loadMacKeyboard().then(
    (keyboard) => {
      const releases = keyboard.releaseCount();
      const pressed = Array.from({ length: LAST_TYPING_KEY_CODE + 1 }, (_, code) => code).filter(
        keyboard.isDown,
      );
      isHeld = () =>
        pressed.length > 0 &&
        keyboard.releaseCount() === releases &&
        pressed.every(keyboard.isDown);
    },
    () => {},
  );
  return () => isHeld();
}
