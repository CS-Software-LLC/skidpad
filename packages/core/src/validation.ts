/**
 * `@skidpad/core/validation` — the same API as the main entry, loading the
 * validation build of the core, which also runs the standard manoeuvres
 * through {@link Skidpad.runScenario} (ADR-0046).
 *
 * The main entry's core leaves the scenarios out to keep a game's download
 * small (about 35 KB gzipped); its `runScenario` throws. Tools, tests and
 * tuning pages that run scenarios load this one instead:
 *
 * ```ts
 * import { init } from "@skidpad/core/validation";
 * const sp = await init();
 * const r = sp.runScenario({ scenario: "understeerGradient", definition: {} });
 * ```
 *
 * Both builds come from the same sources and simulate identically.
 */
import { instantiateCore } from "./wasm/instantiate.js";
import { Skidpad } from "./core.js";
import type { InitOptions } from "./api.js";

export * from "./api.js";

/** Default location of the validation build shipped with the package. */
export function defaultValidationWasmUrl(): URL {
  return new URL("../wasm/skidpad-validation.wasm", import.meta.url);
}

/** Load the validation build of the core. Call once and share the result. */
export async function init(options: InitOptions = {}): Promise<Skidpad> {
  const exports = await instantiateCore(options.wasm ?? defaultValidationWasmUrl());
  return new Skidpad(exports);
}
