import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { LOGITECH_VENDOR_ID, LOGITECH_WHEELS, PID_WHEELS } from "../src/index.js";

const page = readFileSync(new URL("../../../apps/docs/guide/wheels.md", import.meta.url), "utf8");
const hex = (n: number) => n.toString(16).padStart(4, "0");

describe("tested wheels list", () => {
  const wheels = [
    ...LOGITECH_WHEELS.map((w) => ({ ...w, vendorId: LOGITECH_VENDOR_ID })),
    ...PID_WHEELS,
  ];
  it.each(wheels.map((w) => [w.name, `${hex(w.vendorId)}:${hex(w.productId)}`]))(
    "has a row for the %s (%s)",
    (_name, id) => {
      const rows = page.split("\n").filter((l) => l.startsWith("|") && l.includes(`\`${id}\``));
      expect(rows).toHaveLength(1);
    },
  );
});
