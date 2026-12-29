/**
 * The worker's side of the freeze guard (ADR-0052): its own handle to the
 * wheel, used for one thing, sending zero force when the page's beat stops.
 */
import type { ForceGuardPort, GuardReply, GuardReport, GuardRequest } from "./forceGuard.js";
import { pickHidppDevice } from "./logitech.js";
import {
  outputReportIds,
  webHid,
  type HidDeviceLike,
  type HidInputReportEventLike,
  type HidLike,
} from "./webHidSink.js";

/** How often the beat is checked, s. */
const CHECK_INTERVAL = 0.025;
/**
 * The zero is repeated this often, s, and this many times: a force the page
 * sent just before it hung may still have been on its way.
 */
const REPEAT_INTERVAL = 0.1;
const REPEATS = 5;
/** How long the wheel has to answer the test report, s. */
const ANSWER_TIMEOUT = 0.5;

/** Serve one page's `ForceGuard` on `port` until the worker is terminated. */
export function serveForceGuard(
  port: Pick<ForceGuardPort, "postMessage" | "addEventListener">,
  hid: HidLike | undefined = webHid(),
): void {
  let device: HidDeviceLike | undefined;
  let zero: GuardReport | undefined;
  let timeout = Infinity;
  let lastBeat = 0;
  let lastSent = -Infinity;
  let sends = 0;
  let sending = false;
  let told = false;
  let hidden = false;
  let watching: ReturnType<typeof setInterval> | undefined;

  const now = (): number => performance.now() / 1000;
  const reply = (r: GuardReply): void => port.postMessage(r);

  const check = (): void => {
    const t = now();
    if (hidden || t - lastBeat <= timeout) {
      sends = 0;
      told = false;
      return;
    }
    if (sending || sends >= REPEATS || t - lastSent < REPEAT_INTERVAL || !device || !zero) return;
    sending = true;
    lastSent = t;
    sends++;
    device
      .sendReport(zero.reportId, zero.data)
      .then(
        () => {
          if (!told) reply({ type: "stalled", ok: true });
          told = true;
        },
        (e: unknown) => {
          if (sends < REPEATS) {
            lastSent = -Infinity; // again at the next check
          } else if (!told) {
            reply({ type: "stalled", ok: false, reason: String(e) });
            told = true;
          }
        },
      )
      .finally(() => {
        sending = false;
      });
  };

  const arm = async (m: Extract<GuardRequest, { type: "arm" }>): Promise<void> => {
    if (!hid) throw new Error("this browser has no WebHID in workers");
    const same = (await hid.getDevices()).filter(
      (d) => d.vendorId === m.vendorId && d.productId === m.productId,
    );
    const found =
      m.protocol === "hidpp"
        ? pickHidppDevice(same)
        : (same.find((d) => outputReportIds(d)?.has(m.zero.reportId)) ?? same[0]);
    if (!found) throw new Error("its worker was not given the wheel");
    if (!found.opened) await found.open();
    // Sent and answered through this handle: proof it works, before any force.
    const answered = m.protocol === "hidpp" ? answer(found, m.zero) : Promise.resolve(true);
    await found.sendReport(m.zero.reportId, m.zero.data);
    if (!(await answered)) throw new Error("the wheel did not answer its worker");
    device = found;
    zero ??= m.zero;
    timeout = m.timeout;
    lastBeat = now();
    watching ??= setInterval(check, CHECK_INTERVAL * 1000);
  };

  port.addEventListener("message", (e) => {
    const m = e.data as GuardRequest;
    if (m.type === "beat") {
      lastBeat = now();
    } else if (m.type === "hidden") {
      hidden = m.hidden;
      lastBeat = now();
    } else if (m.type === "zero") {
      zero = m.zero;
    } else if (m.type === "arm") {
      zero = undefined;
      arm(m).then(
        () => reply({ type: "armed", ok: true }),
        (err: unknown) =>
          reply({
            type: "armed",
            ok: false,
            reason: err instanceof Error ? err.message : String(err),
          }),
      );
    }
  });
}

/** Whether the wheel takes a HID++ report: its reply echoes feature and function. */
function answer(device: HidDeviceLike, report: GuardReport): Promise<boolean> {
  return new Promise((resolve) => {
    const done = (ok: boolean): void => {
      clearTimeout(timer);
      device.removeEventListener("inputreport", listen);
      resolve(ok);
    };
    const listen = (e: HidInputReportEventLike): void => {
      if (e.data.byteLength < 3) return;
      if (e.data.getUint8(1) === report.data[1] && e.data.getUint8(2) === report.data[2]) {
        done(true);
      }
    };
    const timer = setTimeout(() => done(false), ANSWER_TIMEOUT * 1000);
    device.addEventListener("inputreport", listen);
  });
}
