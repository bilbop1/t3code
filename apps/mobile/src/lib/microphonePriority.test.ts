import { describe, expect, it } from "vite-plus/test";

import {
  type MicrophoneEntry,
  microphoneOrder,
  preferredMicrophoneInput,
} from "./microphonePriority";

const iPhone = { uid: "Built-In Microphone", name: "iPhone Microphone", type: "MicrophoneBuiltIn" };
const airPods = { uid: "airpods", name: "Julius’s AirPods Pro", type: "BluetoothHFP" };
const bose = { uid: "bose", name: "Julius’s Bose QC", type: "BluetoothHFP" };
const civic = { uid: "civic", name: "Honda Civic", type: "BluetoothHFP" };
const carPlay = { uid: "carplay", name: "CarPlay", type: "CarAudio" };
const usb = { uid: "usb", name: "Shure MV7", type: "USBAudio" };

describe("preferredMicrophoneInput", () => {
  const order: MicrophoneEntry[] = [
    { kind: "builtIn" },
    { kind: "bluetooth", uid: "bose", name: bose.name },
    { kind: "wired" },
    { kind: "bluetooth" },
    { kind: "bluetooth", uid: "airpods", name: airPods.name },
    { kind: "carPlay" },
  ];

  it("ranks unlisted devices of a kind at that kind, ahead of a device listed below it", () => {
    expect(preferredMicrophoneInput([airPods, civic], order)).toBe(civic);
    expect(preferredMicrophoneInput([airPods, bose], order)).toBe(bose);
    expect(preferredMicrophoneInput([airPods, usb], order)).toBe(usb);
    expect(preferredMicrophoneInput([airPods, carPlay], order)).toBe(airPods);
    expect(preferredMicrophoneInput([airPods, iPhone], order)).toBe(iPhone);
    const headset = { uid: "android:7:headset", name: "Astro A50", type: "BluetoothSCO" };
    const phoneMic = { uid: "android:15:phone", name: "Phone Mic", type: "MicrophoneBuiltIn" };
    expect(preferredMicrophoneInput([headset, phoneMic], microphoneOrder([], "android"))).toBe(
      phoneMic,
    );
    expect(preferredMicrophoneInput([headset, usb, phoneMic], microphoneOrder([], "android"))).toBe(
      usb,
    );
  });

  it("moves built-in ahead of auto-remembered Android Bluetooth headsets until user customizes", () => {
    const headset = { uid: "android:7:a50", name: "Astro A50", type: "BluetoothSCO" };
    const phoneMic = { uid: "android:15:phone", name: "Phone Mic", type: "MicrophoneBuiltIn" };
    const legacyAutoSaved: MicrophoneEntry[] = [
      { kind: "wired" },
      { kind: "bluetooth", uid: headset.uid, name: headset.name },
      { kind: "bluetooth" },
      { kind: "builtIn" },
    ];
    const upgraded = microphoneOrder(legacyAutoSaved, "android", false);
    expect(upgraded).toEqual([
      { kind: "wired" },
      { kind: "builtIn" },
      { kind: "bluetooth", uid: headset.uid, name: headset.name },
      { kind: "bluetooth" },
    ]);
    expect(preferredMicrophoneInput([headset, phoneMic], upgraded)).toBe(phoneMic);

    const userChosen = microphoneOrder(legacyAutoSaved, "android", true);
    expect(preferredMicrophoneInput([headset, phoneMic], userChosen)).toBe(headset);
  });
});
