import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { wheelReportUrl } from "./wheelReport.js";

describe("wheel report link", () => {
  it("fills in fields the form has", () => {
    const form = readFileSync(
      new URL("../../../.github/ISSUE_TEMPLATE/wheel_report.yml", import.meta.url),
      "utf8",
    );
    const wheel = "G29 (Vendor: 046d Product: c24f)";
    const q = new URL(wheelReportUrl(wheel, "own USB lead", "Chrome")).searchParams;
    expect(q.get("template")).toBe("wheel_report.yml");
    expect(q.get("wheel")).toBe(wheel);
    for (const key of q.keys()) if (key !== "template") expect(form).toContain(`id: ${key}\n`);
  });

  it("leaves out what is not known", () => {
    expect([...new URL(wheelReportUrl()).searchParams.keys()]).toEqual(["template"]);
  });
});
