# Tested wheels

Which steering wheels work with Skidpad, and which ones somebody has really
tried. So far that is one wheel, so if you have another,
[report your wheel](https://github.com/CS-Software-LLC/skidpad/issues/new?template=wheel_report.yml).
It takes a couple of minutes, and "it just works" is as useful as a fault.

- **Tested**: driven on the real wheel.
- **Untested**: Skidpad has code for it, written from public
  documents and drivers, but nobody has reported trying it.
- **None**: Skidpad can't send this wheel any force yet.

Steering, pedals and shifting go through the browser's Gamepad API, and the
sandbox's **Guided setup** is made to work with any wheel the browser shows
as a gamepad. Force feedback needs code for each kind of wheel, and a
Chromium browser (Chrome, Edge, Opera or Brave) on a computer. Firefox and
Safari can read a wheel but can't push it.

## Current wheels

| Wheel                                     | USB id      | Steering and pedals | Force feedback |
| ----------------------------------------- | ----------- | ------------------- | -------------- |
| Logitech G PRO (Xbox / PC)                | `046d:c272` | **Tested** (1)      | **Tested** (1) |
| Logitech G PRO (PlayStation)              | `046d:c268` | Untested            | Untested       |
| Logitech G923 (Xbox / PC)                 | `046d:c26e` | Untested            | Untested       |
| Logitech G923 (PlayStation)               | `046d:c266` | Untested            | Untested (2)   |
| Logitech G920                             | `046d:c262` | Untested            | Untested       |
| Logitech G29                              | `046d:c24f` | Untested            | Untested (3)   |
| Fanatec, Thrustmaster, Simagic and others | any         | Untested            | None           |

1. Driven by the project's owner in Chrome on Windows 11, October to December
   2026: steering, pedals,
   paddles, force feedback at 60 % strength, the freeze guard, and a Logitech
   G RS H-shifter plugged into the wheel base.
2. Not recognised by its USB id yet, so **Logitech, protocol from the model**
   picks the wrong protocol. Choose **Logitech classic** in the wheel panel
   before you connect.
3. The road's forces only. The wheel's own friction and damping effects are
   not sent to wheels that use the classic protocol.

## Wheels that use the USB standard

These describe their force feedback by a public USB standard, so one piece of
code should drive them all. It has only ever run against a simulated wheel.
**All are untested**, steering included. In the wheel panel, choose
**USB standard**.

Until an owner reports back, each is held to 2.5 N·m, about a Logitech G29,
and gets no force until **Test pulse** has seen it turn.

| Wheel                         | USB id                   |
| ----------------------------- | ------------------------ |
| MOZA R3                       | `346e:0005`, `346e:0015` |
| MOZA R5                       | `346e:0004`, `346e:0014` |
| MOZA R9                       | `346e:0002`, `346e:0012` |
| MOZA R12                      | `346e:0006`, `346e:0016` |
| MOZA R16, R21                 | `346e:0000`, `346e:0010` |
| Simucube 2 Sport              | `16d0:0d61`              |
| Simucube 2 Pro                | `16d0:0d60`              |
| Simucube 2 Ultimate           | `16d0:0d5f`              |
| Simucube 1                    | `16d0:0d5a`              |
| Asetek La Prima               | `2433:f303`              |
| Asetek Forte                  | `2433:f301`              |
| Asetek Invicta                | `2433:f300`              |
| Asetek Tony Kanaan            | `2433:f306`              |
| Cammus C5                     | `3416:0301`              |
| Cammus C12                    | `3416:0302`              |
| VRS DirectForce Pro           | `0483:a355`              |
| SimXperience AccuForce Pro    | `1fc9:804c`              |
| Turtle Beach VelocityOne Race | `10f5:7077`              |
| PXN V10                       | `11ff:3245`              |
| PXN V12                       | `11ff:1212`              |
| PXN V12 Lite                  | `11ff:1112`, `11ff:1211` |
| OpenFFBoard                   | `1209:ffb0`              |
| FFBeast Wheel                 | `045b:59d7`              |

The ids are those of wheels that work with Linux's driver for the same
standard. Another wheel that follows it can connect too. Set the wheel's
rotation in its maker's software: the standard has no way to do it from here.
An Asetek base may need its high-torque mode turned on there too.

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
3. For force feedback, read
   [Safety first](/guide/force-feedback#safety-first). If your wheel
   is not a Logitech, choose **USB standard**. Then press **Connect wheel**,
   take your hands off, and press **Test pulse**. It needs the guided setup
   to have been run on a wheel the sandbox doesn't know. On a gear or belt
   wheel, also press **Gear / belt**.
4. Press **Report this wheel** in the panel. It opens a form on GitHub with
   the wheel and browser filled in, and nothing is sent until you submit it.
   If something didn't work, paste in the text from **Copy log** too.

## Adding a wheel to the list

One report from a real wheel is enough to change a row. Mark only what was
tried, and link the report in a note under the table. A wheel added to
`LOGITECH_WHEELS` or `PID_WHEELS` in `@skidpad/input` needs a row here, and a test checks
that it has one.
