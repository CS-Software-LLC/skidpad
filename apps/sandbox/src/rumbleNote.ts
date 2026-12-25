/** Ids of the gamepads the browser shows the page now. */
export function connectedPadIds(): string[] {
  const ids: string[] = [];
  for (const p of navigator.getGamepads?.() ?? []) if (p?.connected) ids.push(p.id);
  return ids;
}

/**
 * Whether to say that rumble needs Bluetooth: an Xbox pad on a Mac. macOS
 * accepts rumble for a wired Xbox pad and drops it without an error
 * (https://github.com/libsdl-org/SDL/issues/14800), and the page cannot see
 * which way the pad is connected. Wired, macOS names the pad just
 * "Controller", so that counts as one too.
 */
export function needsBluetoothForRumble(platform: string, ids: readonly string[]): boolean {
  return platform.startsWith("Mac") && ids.some((id) => /xbox|^controller\b/i.test(id));
}
