import { describe, expect, it } from "@effect/vitest";

import {
  microphoneOrder,
  preferredMicrophoneInput,
  rememberMicrophones,
} from "./microphonePriority.ts";

describe("microphonePriority", () => {
  it("builds default orders for iOS (with CarPlay) and Android (without CarPlay)", () => {
    expect(microphoneOrder([], "ios")).toEqual([
      { kind: "wired" },
      { kind: "bluetooth" },
      { kind: "builtIn" },
      { kind: "carPlay" },
    ]);
    expect(microphoneOrder([], "android")).toEqual([
      { kind: "wired" },
      { kind: "builtIn" },
      { kind: "bluetooth" },
    ]);
  });

  it("prefers built-in over paired Android Bluetooth headsets unless customized", () => {
    const headset = { uid: "android:7:a50", name: "Astro A50", type: "BluetoothSCO" };
    const phone = { uid: "android:15:phone", name: "Phone Mic", type: "MicrophoneBuiltIn" };
    const legacy = [
      { kind: "wired" as const },
      { kind: "bluetooth" as const, uid: headset.uid, name: headset.name },
      { kind: "bluetooth" as const },
      { kind: "builtIn" as const },
    ];
    expect(
      preferredMicrophoneInput([headset, phone], microphoneOrder(legacy, "android", false)),
    ).toBe(phone);
    expect(
      preferredMicrophoneInput([headset, phone], microphoneOrder(legacy, "android", true)),
    ).toBe(headset);
  });

  it("remembers wired and Bluetooth microphones above their generic fallback row", () => {
    const initial = microphoneOrder([], "ios");
    const updated = rememberMicrophones(initial, [
      { uid: "bt-1", name: "AirPods Pro", type: "BluetoothHFP" },
      { uid: "builtin", name: "iPhone Microphone", type: "MicrophoneBuiltIn" },
    ]);
    expect(updated).toEqual([
      { kind: "wired" },
      { kind: "bluetooth", uid: "bt-1", name: "AirPods Pro" },
      { kind: "bluetooth" },
      { kind: "builtIn" },
      { kind: "carPlay" },
    ]);
  });

  it("picks the highest priority connected microphone", () => {
    const order = microphoneOrder(
      [{ kind: "builtIn" }, { kind: "bluetooth", uid: "bt-1", name: "AirPods Pro" }],
      "ios",
    );
    const chosen = preferredMicrophoneInput(
      [
        { uid: "bt-1", name: "AirPods Pro", type: "BluetoothHFP" },
        { uid: "builtin", name: "iPhone Microphone", type: "MicrophoneBuiltIn" },
      ],
      order,
    );
    expect(chosen?.uid).toBe("builtin");
  });
});
