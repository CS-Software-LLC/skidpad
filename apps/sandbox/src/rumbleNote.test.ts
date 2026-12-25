import { describe, expect, it } from "vitest";
import { needsBluetoothForRumble } from "./rumbleNote.js";

describe("rumble note", () => {
  it("shows for an Xbox pad on a Mac, wired or not", () => {
    expect(needsBluetoothForRumble("MacIntel", ["Controller (STANDARD GAMEPAD)"])).toBe(true);
    expect(
      needsBluetoothForRumble("MacIntel", ["Xbox Wireless Controller (STANDARD GAMEPAD)"]),
    ).toBe(true);
  });

  it("stays away for other pads, other systems and no pad", () => {
    expect(needsBluetoothForRumble("MacIntel", ["DualSense Wireless Controller"])).toBe(false);
    expect(needsBluetoothForRumble("Win32", ["Xbox 360 Controller"])).toBe(false);
    expect(needsBluetoothForRumble("MacIntel", [])).toBe(false);
  });
});
