/** Links to the public list of tested wheels and its report form. */
export const TESTED_WHEELS_URL = "https://skidpad.dev/docs/guide/wheels";

/**
 * The "wheel report" issue form, with what the browser knows filled in: the
 * parameter names are the field ids in `.github/ISSUE_TEMPLATE/wheel_report.yml`.
 * Nothing is sent until the user submits the form.
 */
export function wheelReportUrl(wheel?: string, extras?: string, browser?: string): string {
  const url = new URL("https://github.com/CS-Software-LLC/skidpad/issues/new");
  url.searchParams.set("template", "wheel_report.yml");
  if (wheel) url.searchParams.set("wheel", wheel);
  if (extras) url.searchParams.set("extras", extras);
  if (browser) url.searchParams.set("browser", browser);
  return url.href;
}
