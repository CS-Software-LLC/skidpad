# Tested wheels

Which steering wheels work with Skidpad, and which ones somebody has really
tried. So far that is one wheel, so if you have another,
[report your wheel](https://github.com/CS-Software-LLC/skidpad/issues/new?template=wheel_report.yml).
It takes a couple of minutes, and "it just works" is as useful as a fault.

- **Tested**: driven on the real wheel.
- **Untested**: Skidpad has code for it, written from the public Linux
  drivers, but nobody has reported trying it.
- **None**: Skidpad can't send this wheel any force yet.

Steering, pedals and shifting go through the browser's Gamepad API, and the
sandbox's **Guided setup** is made to work with any wheel the browser shows
as a gamepad. Force feedback needs code for each kind of wheel, and a
Chromium browser (Chrome, Edge, Opera or Brave) on a computer. Firefox and
Safari can read a wheel but can't push it.

## Current wheels

| Wheel                                                     | USB id      | Steering and pedals | Force feedback |
| --------------------------------------------------------- | ----------- | ------------------- | -------------- |
| Logitech G PRO (Xbox / PC)                                | `046d:c272` | **Tested** (1)      | **Tested** (1) |
| Logitech G PRO (PlayStation)                              | `046d:c268` | Untested            | Untested       |
| Logitech G923 (Xbox / PC)                                 | `046d:c26e` | Untested            | Untested       |
| Logitech G923 (PlayStation)                               | `046d:c266` | Untested            | Untested (2)   |
| Logitech G920                                             | `046d:c262` | Untested            | Untested       |
| Logitech G29                                              | `046d:c24f` | Untested            | Untested (3)   |
| Fanatec, Thrustmaster, MOZA, Simucube, Simagic and others | any         | Untested            | None           |

1. Driven by the project's owner in Chrome on Windows 11, October to December
   2026: steering, pedals,
   paddles, force feedback at 60 % strength, the freeze guard, and a Logitech
   G RS H-shifter plugged into the wheel base.
2. Not recognised by its USB id yet, so **Logitech, protocol from the model**
   picks the wrong protocol. Choose **Logitech classic** in the wheel panel
   before you connect.
3. The road's forces only. The wheel's own friction and damping effects are
   not sent to wheels that use the classic protocol.

## Older Logitech wheels

All of these use the classic protocol (note 3 applies), and all are untested.

| Wheel                    | USB id      |
| ------------------------ | ----------- |
| G27                      | `046d:c29b` |
| G25                      | `046d:c299` |
| Driving Force GT         | `046d:c29a` |
| Driving Force Pro        | `046d:c298` |
| Driving Force/Formula EX | `046d:c294` |
| MOMO Racing              | `046d:ca03` |
| MOMO Force               | `046d:c295` |
| WingMan Formula Force GP | `046d:c293` |

Many wheels show up under a different USB id in each mode, so a wheel can be
in the list and still not be recognised. The sandbox's wheel panel shows the
id the browser sees.

## Try your wheel

1. Open the [sandbox](https://skidpad.dev/sandbox/) in Chrome or Edge, turn
   the wheel once so the browser notices it, and open **Wheel setup &
   assists**.
2. Run **Guided setup** and drive a little.
3. For force feedback on a Logitech wheel, read
   [Safety first](/guide/force-feedback#safety-first). Then press **Connect
   wheel**, take your hands off, and press **Test pulse**. On a gear or belt
   wheel, also press **Gear / belt**.
4. Press **Report this wheel** in the panel. It opens a form on GitHub with
   the wheel and browser filled in, and nothing is sent until you submit it.
   If something didn't work, paste in the text from **Copy log** too.

## Adding a wheel to the list

One report from a real wheel is enough to change a row. Mark only what was
tried, and link the report in a note under the table. A wheel added to
`LOGITECH_WHEELS` in `@skidpad/input` needs a row here, and a test checks
that it has one.
