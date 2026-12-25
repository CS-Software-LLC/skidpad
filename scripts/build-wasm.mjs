#!/usr/bin/env node
// Builds crates/skidpad-wasm for wasm32-unknown-unknown, optionally runs wasm-opt,
// copies the binary into packages/core/wasm/, and generates the inline
// (base64) module used by the `-compat` build. See ADR-0003.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { installWasm, root, sourceHash, wasmOut } from "./lib/wasm-artifact.mjs";

const release = process.argv.includes("--release") || process.env.CI === "true";
const profile = release ? "wasm-release" : "dev";
const profileDir = release ? "wasm-release" : "debug";

// Two builds from the same sources (ADR-0046): the lean core games ship,
// and the validation build with the scenarios for tools and tests.
const cargoArgs = (features) => [
  "build",
  "-p",
  "skidpad-wasm",
  "--target",
  "wasm32-unknown-unknown",
  "--profile",
  profile,
  ...(features.length ? ["--features", features.join(",")] : []),
];
// The core reports the source hash as `Skidpad.simulationVersion`: builds
// from the same sources simulate identically, so a replay checks it rather
// than a version number that may not move when the physics does.
const crateVersion = /\[workspace\.package\][^[]*?\nversion = "([^"]+)"/.exec(
  readFileSync(join(root, "Cargo.toml"), "utf8"),
)?.[1];
if (!crateVersion) throw new Error("[build-wasm] no workspace.package version in Cargo.toml");
const SKIDPAD_BUILD_VERSION = `${crateVersion}+${sourceHash().slice(0, 16)}`;
// serde's panic locations embed absolute paths under CARGO_HOME, so the
// binary (and its gzipped size) differed between machines. Mapping it to a
// fixed prefix makes a local build match CI's byte for byte. The encoded
// form keeps any RUSTFLAGS and survives spaces in the path.
const cargoHome = process.env.CARGO_HOME || join(homedir(), ".cargo");
const rustflags = process.env.CARGO_ENCODED_RUSTFLAGS
  ? process.env.CARGO_ENCODED_RUSTFLAGS.split("\x1f")
  : (process.env.RUSTFLAGS ?? "").split(/\s+/).filter(Boolean);
rustflags.push(`--remap-path-prefix=${cargoHome}=/cargo`);

function build(features) {
  const args = cargoArgs(features);
  console.log(`[build-wasm] cargo ${args.join(" ")} (version ${SKIDPAD_BUILD_VERSION})`);
  execFileSync("cargo", args, {
    cwd: root,
    stdio: "inherit",
    env: {
      ...process.env,
      SKIDPAD_BUILD_VERSION,
      CARGO_ENCODED_RUSTFLAGS: rustflags.join("\x1f"),
    },
  });

  const built = join(root, "target", "wasm32-unknown-unknown", profileDir, "skidpad_wasm.wasm");
  let bytes = readFileSync(built);

  // Size pass. Never changes semantics: it runs no optimisation passes, only
  // re-encodes the module, which drops the padded LEB128 integers the linker
  // leaves (about 7 % of the file, 1 % gzipped). `-Os` and `-Oz` shrink the
  // raw file further but compress worse, and the budget is on the gzipped
  // size. The features are the ones rustc enables for wasm32. Uses the
  // binaryen package (a dev dependency), then a wasm-opt on the PATH.
  const WASM_FEATURES = [
    "--enable-bulk-memory",
    "--enable-bulk-memory-opt",
    "--enable-nontrapping-float-to-int",
    "--enable-sign-ext",
    "--enable-mutable-globals",
    "--enable-multivalue",
    "--enable-reference-types",
  ];
  for (const bin of [join(root, "node_modules", ".bin", "wasm-opt"), "wasm-opt"]) {
    const probe = spawnSync(bin, ["--version"], { stdio: "ignore" });
    if (probe.status === 0) {
      const r = spawnSync(
        bin,
        [...WASM_FEATURES, "--strip-debug", "--strip-producers", built, "-o", built + ".opt"],
        {
          stdio: "inherit",
        },
      );
      if (r.status === 0) {
        bytes = readFileSync(built + ".opt");
        break;
      }
    }
  }
  return bytes;
}

const lean = build([]);
const full = build(["validation"]);
installWasm(lean, full);

const gz = gzipSync(lean).length;
const gzFull = gzipSync(full).length;
console.log(
  `[build-wasm] ${profile}: ${statSync(wasmOut).size} bytes (${gz} gzipped) -> packages/core/wasm/skidpad.wasm; validation build ${full.length} bytes (${gzFull} gzipped) -> packages/core/wasm/skidpad-validation.wasm`,
);
if (release && gz > 224 * 1024) {
  console.error(`[build-wasm] gzipped size ${gz} exceeds the 224 KB budget (ADR-0026)`);
  process.exit(1);
}
