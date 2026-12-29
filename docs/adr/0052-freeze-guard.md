# ADR-0052: A worker zeroes the wheel when the page hangs

- Status: Accepted (**Test freeze guard** passed on a G PRO, 2026-12-25).
- Date: 2026-12-25

## Context

The sink's watchdog is a timer on the page's own thread, so it stops with the
page. The G PRO ignores a force's lifetime (measured 2026-11-18), so a page
that hangs, or waits at a breakpoint, leaves the last force on the wheel. At
the default strength that is up to 6.6 N·m, and 11 at full (ADR-0050).

## Decision

**A worker holds a second handle to the wheel, for one job.** The page sends
it a beat every 40 ms and, once, the exact report that zeroes the playing
effect. After 150 ms without a beat the worker sends that report, and repeats
it up to five times in case a force was still on its way.

**The page keeps sending every force itself.** Nothing is added to the wheel
loop's delay, and closing the tab still zeroes the wheel at once.

**The guard proves itself on every connect.** The worker sends a zero and waits
for the wheel to answer it before any force plays. When that fails the wheel
still works, as it did before, and the panel says there is no guard and why.
**Test freeze guard** goes further: it hangs the page for 0.7 s while a light
torque turns the wheel, and checks that the push stopped.

**After any stall the force comes back over half a second.** The
direct-drive slew alone would return all of it in 20 ms, to hands that have
got used to a dead wheel.

**The guard is off duty while the page is hidden** (added 2026-12-29). A
browser slows a hidden page's timers to about one a second, so the beat looked
like a hang and a background tab cut the force of the tab that was driving,
over and over. The sink zeroes the force itself when its page is hidden.

**Friction and damping stay on.** They only resist motion.

The 40 ms, 150 ms and half second are our own choices, not from a source.

## Alternatives considered

- **Move all sending into the worker.** The page still computes the torque, so
  it adds a hop to a loop that is sensitive to delay, and a closing page can
  no longer zero the wheel by itself.
- **Reset all effects instead of zeroing one.** It would also drop the
  damping, and the page would come back to effects that no longer exist.
- **Warn only.** It does not take the force off.

## Consequences

- A frame longer than about 0.12 s now fades the force in again. That is
  rare outside loading, and a drop in force is the safe side.
- The worker lives in the page's process. If the whole browser or its tab
  process crashes, it goes too, and what the wheel does then is up to the
  wheel.
- Needs WebHID in workers (Chromium 131 by its announcement). Two handles to a
  G PRO work together (2026-12-25); on another wheel the check on connect
  finds out.
- An app must pass `guard` to `LogitechWebHidSink` to get it, because only the
  app's bundler can make the worker.
- Tests: `packages/input/test/forceGuard.test.ts`.
