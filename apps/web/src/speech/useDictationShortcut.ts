import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import type { ResolvedKeybindingsConfig } from "@t3tools/contracts/keybindings";
import { useEffect, useRef, type RefObject } from "react";

import { isCommandPaletteOpen } from "../commandPaletteBus";
import {
  ESCAPE_LAYER_SELECTOR,
  threadFindTakesEscape,
} from "../components/chat/composerFocusRedirect";
import { stashDrawerTakesEscape } from "../components/chat/ComposerStashMenu";
import { useClientSettings } from "../hooks/useSettings";
import { resolveShortcutCommand, shortcutLabelForCommand } from "../keybindings";
import { isElementOfAnyWindow, useOwnerWindow } from "../lib/ownerWindow";
import { isPreviewFocused } from "../lib/previewFocus";
import { getTerminalFocusOwner } from "../lib/terminalFocus";
import { backgroundVoiceInput } from "./voiceInputSession";

const HOLD_THRESHOLD_MS = 300;

function shouldFinishDictationOnRelease(mode: "auto" | "hold" | "toggle", elapsedMs: number) {
  return mode === "hold" || (mode === "auto" && elapsedMs >= HOLD_THRESHOLD_MS);
}

type SpeechActions = {
  available: boolean;
  state: VoiceInputState;
  start(): Promise<void>;
  stop(): Promise<void>;
  bindRecording(): { stop(): Promise<void>; cancel(): void };
  cancel(): void;
};

export type DictationKeyHandlers = {
  keydown(event: KeyboardEvent): void;
  keyup(event: KeyboardEvent): void;
  blur(): void;
};

type ShortcutInput = {
  keybindings: ResolvedKeybindingsConfig;
  speech: SpeechActions;
  disabled: boolean;
  terminalOpen: boolean;
  modelPickerOpen: boolean;
  menuOpen?: boolean;
  /** Resolve the chord as if the preview had focus; the keys arrive relayed from its guest. */
  previewFocus?: boolean;
  /** When set, the chord targets this editor only while it has focus. */
  targetRef?: RefObject<HTMLElement | null>;
  /** An editor outside this document reports whether it holds the keyboard. */
  ownsFocus?: () => boolean;
  /** Receives handlers that replay keys an outside editor relayed, as if typed here. */
  subscribeKeys?: (handlers: DictationKeyHandlers) => () => void;
};

// Several editors can bind the chord; the busy one, then the focused one, then the untargeted one wins.
type ShortcutTargets = Map<symbol, () => ShortcutInput>;
const targetsByWindow = new WeakMap<Window, ShortcutTargets>();

function ownsShortcut(targets: ShortcutTargets, id: symbol, view: Window) {
  const entries = [...targets];
  const busy = entries.find(([, read]) => {
    const phase = read().speech.state.phase;
    return phase !== "idle" && phase !== "error";
  });
  if (busy) return busy[0] === id;
  const focused =
    entries.find(([, read]) => read().ownsFocus?.()) ??
    entries.find(([, read]) => read().targetRef?.current?.contains(view.document.activeElement));
  if (focused) return focused[0] === id;
  return entries.find(([, read]) => !read().targetRef && !read().ownsFocus)?.[0] === id;
}

const targetScope = (field: HTMLElement | null | undefined) =>
  field?.closest('[role="dialog"]') ?? field;

// Keys an outside editor (the preview guest) relays arrive on window, so remember their editor.
const relayedFrom = new WeakMap<Event, symbol>();

// Escape belongs first to an open layer outside this editor, then to another shown dictation
// editor or the dialog hosting it, then to any other dialog, so those close before dictation
// cancels. The editor is checked before dialogs, since one dialog can host several editors.
function inOtherShortcutTarget(targets: ShortcutTargets, id: symbol, event: Event) {
  const source = relayedFrom.get(event);
  if (source) return source !== id;
  const target = event.target;
  if (!isElementOfAnyWindow(target)) return false;
  const input = targets.get(id)?.();
  const own = input?.targetRef?.current;
  const others = [...targets]
    .filter(([other]) => other !== id)
    .map(([, read]) => read().targetRef?.current)
    .filter((field): field is HTMLElement => !!field?.getClientRects().length);
  if (openLayerOutside(target, own, input?.modelPickerOpen ?? false)) return true;
  for (const scope of [(field?: HTMLElement | null) => field, targetScope]) {
    if (scope(own)?.contains(target)) return false;
    if (others.some((field) => scope(field)?.contains(target))) return true;
  }
  const dialog = target.closest('[role="dialog"]');
  return !!dialog && !dialog.contains(own ?? null);
}

// An open drawer, menu or find bar that does not host this editor dismisses on Escape first.
// Every find bar takes Escape from inside it; the thread find bar also takes it from its own
// chat pane and focus context, as useChatShortcuts does, and the stash drawer only from the
// targets it handles.
function openLayerOutside(
  target: Element,
  own: HTMLElement | null | undefined,
  modelPickerOpen: boolean,
) {
  if (target.closest('[role="search"]')) return true;
  const doc = target.ownerDocument;
  const pane = target.closest("[data-side-chat-pane]");
  const findTakesEscape = threadFindTakesEscape({
    terminalFocus: getTerminalFocusOwner(doc) !== null,
    previewFocus: isPreviewFocused(doc),
    modelPickerOpen,
  });
  return [...doc.querySelectorAll(`${ESCAPE_LAYER_SELECTOR},[data-thread-find-bar]`)].some(
    (layer) =>
      !layer.contains(own ?? null) &&
      !layer.closest("[inert]") &&
      (!layer.matches("[data-thread-find-bar]") ||
        (findTakesEscape && layer.closest("[data-side-chat-pane]") === pane)) &&
      (!layer.matches('[data-composer-stash-drawer="true"]') ||
        stashDrawerTakesEscape(layer, target)),
  );
}

type HoldModifier = "Alt" | "Control" | "Meta" | "Shift";

const HOLD_MODIFIERS: readonly HoldModifier[] = ["Alt", "Control", "Meta", "Shift"];

const CODE_TO_MODIFIER: Record<string, HoldModifier> = {
  AltLeft: "Alt",
  AltRight: "Alt",
  ControlLeft: "Control",
  ControlRight: "Control",
  MetaLeft: "Meta",
  MetaRight: "Meta",
  ShiftLeft: "Shift",
  ShiftRight: "Shift",
};

const KEY_TO_MODIFIER: Record<string, HoldModifier> = {
  Alt: "Alt",
  AltGraph: "Alt",
  Control: "Control",
  Meta: "Meta",
  OS: "Meta",
  Shift: "Shift",
};

type HoldPress = {
  view: Window;
  generation: number;
  code: string;
  key: string;
  modifiers: HoldModifier[];
  startedAt: number;
  mode: "auto" | "hold" | "toggle";
  starting: Promise<void>;
  recording: ReturnType<SpeechActions["bindRecording"]>;
  cleanupDesktopHold: (() => void) | null;
  watchedFrame: Window | null;
};

// The held chord outlives the editor that started it: switching threads can unmount that editor.
let held: HoldPress | null = null;
let holdGeneration = 0;

function desktopDictationHold() {
  return typeof window === "undefined" ? undefined : window.desktopBridge?.dictationHold;
}

function matchesHoldRelease(event: KeyboardEvent, press: HoldPress): boolean {
  if ((event.code || event.key) === press.code || event.key === press.code) return true;
  const modifier = CODE_TO_MODIFIER[event.code] ?? KEY_TO_MODIFIER[event.key];
  return modifier !== undefined && press.modifiers.includes(modifier);
}

function releaseHold(event: KeyboardEvent | null) {
  const press = held;
  if (!press) return;
  // macOS can omit the letter keyup while Command is held; releasing a chord modifier ends it too.
  if (event && !matchesHoldRelease(event, press)) return;
  endHold();
  if (shouldFinishDictationOnRelease(press.mode, performance.now() - press.startedAt)) {
    void press.starting.then(() => {
      if (holdGeneration === press.generation) return press.recording.stop();
    });
  }
}

const releaseHoldOnBlur = () => releaseHold(null);

function unwatchFrameHold(press: HoldPress) {
  if (!press.watchedFrame) return;
  try {
    press.watchedFrame.removeEventListener("keyup", releaseHold, true);
    press.watchedFrame.removeEventListener("blur", releaseHoldOnFrameBlur);
  } catch {}
  press.watchedFrame = null;
}

function watchFrameHold(press: HoldPress, frameWindow: Window) {
  if (press.watchedFrame === frameWindow) return;
  unwatchFrameHold(press);
  press.watchedFrame = frameWindow;
  frameWindow.addEventListener("keyup", releaseHold, true);
  frameWindow.addEventListener("blur", releaseHoldOnFrameBlur);
}

function releaseHoldOnFrameBlur() {
  const press = held;
  if (!press) return;
  unwatchFrameHold(press);
  if (press.view.document.hasFocus()) {
    const active = press.view.document.activeElement;
    if (active && active.tagName === "IFRAME") {
      try {
        const nextFrame = (active as HTMLIFrameElement).contentWindow;
        if (nextFrame && nextFrame.document) {
          watchFrameHold(press, nextFrame);
          return;
        }
      } catch {}
      releaseHold(null);
    }
    return;
  }
  releaseHold(null);
}

function releaseHoldOnWindowBlur() {
  const press = held;
  if (!press) return;
  const active = press.view.document.activeElement;
  if (active && active.tagName === "IFRAME") {
    try {
      const frameWindow = (active as HTMLIFrameElement).contentWindow;
      // Touching frameWindow.document throws SecurityError for cross-origin iframes.
      if (frameWindow && frameWindow.document) {
        watchFrameHold(press, frameWindow);
        return;
      }
    } catch {}
  }
  releaseHold(null);
}

function endHold() {
  const press = held;
  if (!press) return;
  held = null;
  press.view.removeEventListener("keyup", releaseHold, true);
  press.view.removeEventListener("blur", releaseHoldOnWindowBlur);
  unwatchFrameHold(press);
  press.cleanupDesktopHold?.();
  press.cleanupDesktopHold = null;
}

// Outside the hook on purpose: the React Compiler inlines a local copy of `held` in the
// hook's handlers, so the copy would read null once endHold() ran.
function cancelHold() {
  const press = held;
  endHold();
  holdGeneration += 1;
  press?.recording.cancel();
}

function beginHold(press: HoldPress) {
  endHold();
  held = press;
  press.view.addEventListener("keyup", releaseHold, true);
  const desktopHold = press.mode === "toggle" ? undefined : desktopDictationHold();
  if (desktopHold) {
    const unsubscribe = desktopHold.onRelease((event) => {
      if (held?.generation === event.generation) releaseHold(null);
    });
    press.cleanupDesktopHold = () => {
      unsubscribe();
      void desktopHold.stop(press.generation).catch(() => {});
    };
    // Electron main observes keyup across webviews, iframes, pop-outs, and OS blur, so renderer
    // DOM blur (e.g. clicking the side browser pane) must not abort an active hold.
    void desktopHold
      .start({
        generation: press.generation,
        code: press.code,
        key: press.key,
        modifiers: press.modifiers,
      })
      .catch(() => {
        if (held?.generation !== press.generation) return;
        press.cleanupDesktopHold?.();
        press.cleanupDesktopHold = null;
        press.view.addEventListener("blur", releaseHoldOnWindowBlur);
      });
    return;
  }
  press.view.addEventListener("blur", releaseHoldOnWindowBlur);
}

export function useDictationShortcut(input: ShortcutInput) {
  const view = useOwnerWindow();
  const id = useRef(Symbol("dictation-target"));
  const subscribeKeys = input.subscribeKeys;
  const mode = useClientSettings((settings) => settings.voiceShortcutMode);
  const current = useRef(input);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes committed actions to the window keyboard listener and shortcut registry
  useEffect(() => {
    current.current = input;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- owns the window keyboard listeners and dictation target registry entry
  useEffect(() => {
    const targets = targetsByWindow.get(view) ?? new Map<symbol, () => ShortcutInput>();
    targetsByWindow.set(view, targets);
    targets.set(id.current, () => current.current);

    let composingIn: EventTarget | null = null;
    const onCompositionStart = (event: CompositionEvent) => {
      composingIn = event.target;
    };
    const onCompositionEnd = () => {
      composingIn = null;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (!ownsShortcut(targets, id.current, view)) return;
      if (event.isComposing || event.keyCode === 229) return;
      const { speech } = current.current;
      if (
        event.defaultPrevented ||
        isCommandPaletteOpen(view) ||
        (isElementOfAnyWindow(event.target) && event.target.closest("[data-keybinding-capture]"))
      )
        return;
      if (
        event.key === "Escape" &&
        !current.current.menuOpen &&
        !inOtherShortcutTarget(targets, id.current, event)
      ) {
        // Switching routes can unmount the composer while its recording stays in the global pill.
        const recording =
          held !== null || (speech.state.phase !== "idle" && speech.state.phase !== "error")
            ? speech
            : backgroundVoiceInput();
        if (!recording) return;
        event.stopImmediatePropagation();
        // Some browsers drop isComposing on an Escape the input method still owns.
        if (event.target === composingIn) return;
        event.preventDefault();
        recording.cancel();
        cancelHold();
        return;
      }
      const { keybindings, terminalOpen, modelPickerOpen, disabled } = current.current;
      const previewFocus = current.current.previewFocus ?? false;
      const command = resolveShortcutCommand(event, keybindings, {
        matchCommand: (candidate) => candidate === "composer.dictation",
        readContext: () => ({
          terminalFocus: getTerminalFocusOwner(view.document) !== null,
          terminalOpen,
          modelPickerOpen,
          previewFocus,
          previewOpen: previewFocus,
          ...(previewFocus ? { editableFocus: true } : {}),
        }),
      });
      if (command !== "composer.dictation") return;
      const canStart = speech.state.phase === "idle" || speech.state.phase === "error";
      if (canStart && (!speech.available || disabled)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || (!canStart && speech.state.phase !== "recording")) return;
      // macOS may omit the previous non-modifier keyup while Command is held.
      endHold();
      holdGeneration += 1;
      if (speech.state.phase === "recording") {
        void speech.stop();
        return;
      }
      beginHold({
        view,
        generation: holdGeneration,
        code: event.code || event.key,
        key: event.key,
        modifiers: HOLD_MODIFIERS.filter((modifier) => event.getModifierState(modifier)),
        startedAt: performance.now(),
        mode,
        starting: speech.start(),
        recording: speech.bindRecording(),
        cleanupDesktopHold: null,
        watchedFrame: null,
      });
    };
    const relay = (event: KeyboardEvent) => {
      relayedFrom.set(event, id.current);
      view.dispatchEvent(event);
    };
    const unsubscribe = subscribeKeys?.({
      keydown: relay,
      keyup: relay,
      blur: () => {
        if (!desktopDictationHold()) releaseHoldOnBlur();
      },
    });
    view.addEventListener("compositionstart", onCompositionStart, true);
    view.addEventListener("compositionend", onCompositionEnd, true);
    view.addEventListener("keydown", onKeyDown, true);
    return () => {
      targets.delete(id.current);
      unsubscribe?.();
      view.removeEventListener("compositionstart", onCompositionStart, true);
      view.removeEventListener("compositionend", onCompositionEnd, true);
      view.removeEventListener("keydown", onKeyDown, true);
    };
  }, [mode, subscribeKeys, view]);

  return shortcutLabelForCommand(input.keybindings, "composer.dictation", {
    context: { terminalFocus: false, terminalOpen: input.terminalOpen },
  });
}
