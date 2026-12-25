/**
 * Worker entry: `import "@skidpad/input/force-guard"` as the whole body of a
 * worker module, handed to `LogitechWebHidSink` as its `guard`.
 */
import type { ForceGuardPort } from "./forceGuard.js";
import { serveForceGuard } from "./forceGuardWorker.js";

serveForceGuard(globalThis as unknown as ForceGuardPort);
