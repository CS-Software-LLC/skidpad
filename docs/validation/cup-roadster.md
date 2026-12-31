# The cup roadster against the real car

2026-12-25. A test car (ADR-0049), ported from Contact Patch, built from
published figures of the ND2 Mazda MX-5 Cup car, 2020 to 2023 specification:
2.0 litre sealed engine, six-speed sequential gearbox, BFGoodrich g-Force
slicks, no traction or stability control. The real car is named here only as
the source of the figures; the car is "Cup roadster" everywhere else.
Definition: `apps/sandbox/src/cars/cup-roadster.json`. Checked headless only
(and seen running in a headless browser). It has not been driven on the wheel
in Skidpad.

## Results

`crates/skidpad-core/tests/cup_roadster_tests.rs` and
`apps/sandbox/src/cars/cupRoadster.test.ts`. The limits are Contact Patch's,
written there before the car first ran, and have not been approved by Colin.
Every result matches Contact Patch's to the digits it printed, but for 0-60 mph
since the race launch (`launchRpm` 5000, 2026-12-31).

| Check                                                               | Expected                                             | Result                        |
| ------------------------------------------------------------------- | ---------------------------------------------------- | ----------------------------- |
| Steady cornering at 30 m/s                                          | 1.25 to 1.45 g                                       | 1.35 g (fitted, see below)    |
| 0-60 mph from rest                                                  | 4.80 to 6.96 s                                       | 5.39 s (5.51 before ADR-0064) |
| Road load at 60 km/h                                                | 290 N ± 10 %                                         | 274 N                         |
| Road load at 100 km/h                                               | 509 N ± 10 %                                         | 489 N                         |
| Understeer gradient                                                 | 0 to 3 deg/g                                         | 1.26 deg/g                    |
| Full throttle in third from 1.1 g                                   | under 10 deg of sideslip                             | 2.7 deg, 34.4 m/s after 4 s   |
| Released wheel, parked and 60 to 180 km/h, G PRO loop and fast loop | settles, swing under 2 deg                           | settles                       |
| Rim force at the front tires' peak, 90 to 150 km/h                  | at least 30 % below its most, no climb while sliding | 39 to 41 % below              |
| Setup warnings (`checkSetup`)                                       | none                                                 | none                          |

100-0 km/h takes 27.4 m, a mean of 1.44 g. No published braking figure was
found, so this only checks more than 1 g.

The rim check is Contact Patch ADR-0028, which Colin chose on his G PRO in
the Unreal port ("new feels good"). Contact Patch also checks that the rim's
strongest force is within 10 % of 5.0 N·m; that is its wheel's default
strength. Skidpad's default G PRO output tops out at 4.4 N·m and the rim
peaks at 3.2 to 3.3 N·m, so that part is reported, not checked.

What each one is worth:

- **Cornering is fitted, so it proves nothing by itself.** In Contact Patch
  the first tire friction, 1.47, gave 1.27 g. It was raised to 1.56 to reach
  the middle of the range, 1.35 g, as intended.
- **0-60 is independent**, but the reference is the road car of the same
  power, which weighs about the same with a driver aboard.
- **Road load is partly circular:** the drag came from the same EPA figures.

## The tire

No force measurement of this slick, or any slick of its size that we may
use, was found. What is published is its size, vertical stiffness, pressure
and temperature range. Its peak grip is fitted to one magazine's logged
laps. The rest, including cornering stiffness, the slip angle of the peak,
how grip falls with load and how it lets go, is judgement, starting from the
open-wheeler preset's slick. Expect the feel at the limit to be the least
trustworthy part of the car.

## Values and where they come from

| Value                                    | Figure                                | Origin                                                                  |
| ---------------------------------------- | ------------------------------------- | ----------------------------------------------------------------------- |
| Mass                                     | 1140 kg                               | 2475 lb minimum with driver, no fuel [R], plus half a tank (estimate)   |
| Wheelbase, tracks                        | 2310, 1495, 1505 mm                   | [R], stated as maximums                                                 |
| Weight on the front                      | 52 %                                  | road car [M]                                                            |
| Centre of mass height                    | 430 mm                                | estimate                                                                |
| Inertias                                 | 1480, 1340, 365 kg m²                 | scaled from the sports preset                                           |
| Springs                                  | 500 and 300 lb/in                     | [H], which gives no unit                                                |
| Motion ratios                            | 0.63 and 1.0                          | road car [A], judged by eye from the parts                              |
| Front anti-roll bar                      | 25 N/mm at the wheel                  | estimate from its 1.25 in diameter [H]                                  |
| Rear anti-roll bar                       | 2 N/mm at the wheel                   | estimate; the road car's bar [T]                                        |
| Dampers, travels, roll centres           | see `cup-roadster.json`               | estimates                                                               |
| Camber                                   | -2.8 and -3.0 deg                     | builder's starting set-up [G]                                           |
| Grip loss with lean                      | 6.3 per rad², from 5.73 deg, 40 % cap | estimate, from a small race slick (ADR-0056)                            |
| Toe per wheel                            | 1.5 mm out, 1 mm in                   | builder's starting set-up [G]                                           |
| Tire size, vertical stiffness            | 610 mm, 31.6 kgf/mm                   | [B]                                                                     |
| Tire pressure, best temperature          | 26 psi cold, 170 to 210 °F            | [B]                                                                     |
| Tire heat (off by default)               | see `cup-roadster.json`               | estimates, see below                                                    |
| Tire wear (off by default)               | see `cup-roadster.json`               | estimates, see below                                                    |
| Tread width                              | 190 mm                                | the similar Michelin 20/61-17 [K]                                       |
| Power, torque                            | 181 hp at 7000 rpm, 151 lb ft at 4000 | [R], [M]                                                                |
| Rev limit                                | 7500 rpm                              | [C]                                                                     |
| Gear ratios, final drive                 | 5.087 to 1.000, 2.866                 | road car [M]; the race gearbox's are not published                      |
| Differential                             | limited slip                          | [H]; its settings are estimates                                         |
| Brakes                                   | 310 mm discs in front                 | [P]; torques derived from the tires' grip                               |
| Steering                                 | 15.5:1, 2.7 turns                     | road car [M]                                                            |
| Mechanical trail, power assist           | 15 mm, 50 %                           | estimates, chosen so the wheel goes light at the front limit (ADR-0028) |
| Drag area                                | 0.64 m²                               | road car's coast-down [E]                                               |
| ABS on; no traction or stability control |                                       | [G] implies ABS; [W] states the rest                                    |

The engine figures are at the crank and the model has no gearbox or axle
loss, so the car has a few per cent more at the wheels than it should.

## Tire heat and wear

Both are off, so nothing above depends on them. The values are for a game
that turns them on. The maker's guide [B] gives only the best temperature
range; no published stint with temperatures, wear or lap times was found for
this slick, so all of these are estimates:

- **Heat capacities.** Half the default's for the tread, which is about 5 mm
  thick instead of 10, and 14 000 J/K for the carcass, a light tire without
  the wheel.
- **Conductances.** Tread to carcass 100 W/K, about double, because the
  tread is thinner. Tread to road 30 W/K, chosen so that the car, driven hard
  on a 25 °C day with a 35 °C road, settles with its tires between 84 and
  113 °C, in and just over the best range, about five laps from cold.
- **Wear.** 4 mm of rubber, and an abradability of 0.07 mm³/J and a grip loss
  of 12 %, chosen so that a set lasts a 20-lap race at the scanned track
  driven hard, with about 70 % of the most used tire gone after 18 laps. Lap
  times then rise by 0.03 s a lap at a moderate pace and 0.12 s driven
  hard, when the tires overheat. For comparison, a fit to Formula One laps with the fuel's
  effect taken out gives 0.054 to 0.060 s a lap
  ([arXiv 2512.00640](https://arxiv.org/pdf/2512.00640), Table 3).

## Sources

- **R** [IMSA MX-5 Cup Technical Regulations 2026](https://www.imsa.com/wp-content/uploads/sites/32/2026/01/14/TR-MX5-2026-Technical-Regulations-Redline-011426.pdf). The builder's 2020 guide gives 2450 lb.
- **H** [ND.2 vehicle homologation, Rev 14, 2022](https://flisperformance.com/wp-content/uploads/2022/02/ND2-Mazda-MX-5-Cup-Vehicle-Homologation-Rev-14-2022-02-01.pdf)
- **G** [ND.2 user guide, 2020](https://flisperformance.com/wp-content/uploads/2020/09/ND.2-Flis-Performance-Global-MX-5-User-Guide.docx.pdf)
- **B** [BFGoodrich slick care and feeding guide, 2017](https://flisperformance.com/wp-content/uploads/2020/03/ND1-Owner-Information-Mazda-MX-5-Cup-BFG-Care-Feeding-V5-FEB-17-Final.pdf)
- **M** [Mazda USA, 2019 MX-5 specifications](https://www.mazdausa.com/siteassets/pdf/owners-optimized/2019/mx-5-miata-st/2019_mazda_mx5_features_specs.pdf)
- **E** [EPA 2019 Test Car List](https://www.epa.gov/sites/default/files/2020-10/19tstcar-2020-10-02.xlsx), MX-5, 181 hp, manual
- **A** [Autoblog, MX-5 suspension deep dive](https://autoblog.com/2020/04/30/mazda-mx5-miata-suspension-deep-dive/)
- **P** [Mazda Motorsports, Brembo brake package](https://www.mazdamotorsports.com/2024/09/11/parts-spotlight-brembo-mx-5-cup-big-brake-package-for-nd-chassis-mx-5/)
- **S** [Speed Academy, Cup car track test](http://speed.academy/mazda-mx5-cup-car-track-test/)
- **T** [Grassroots Motorsports, Cup car track test](https://grassrootsmotorsports.com/articles/mazda-mx5-cup-car-track-test-and-review/)
- **C** [mx-5cup.com, car info](https://www.mx-5cup.com/about/mx5-car-info)
- **W** [WhichCar, Cup racer against the road car](https://www.whichcar.com.au/features/mazda-mx-5-cup-racer-vs-mazda-mx-5-racers-edge)
- **D** [DSport, hot laps in each MX-5 race car](https://dsportmag.com/the-scene/hot-laps-mazda-miata-mx-5-racecar-generation-gap/)
- **K** [Michelin race tire specifications, 2018](http://rogerkrausracing.com/pdfpricing/Michelin%20Specs%202018.pdf)
- 0-60 times: [181 hp manual cars, four magazine tests](https://www.bouchermazda.com/manufacture-research/mazda-mx-5-miata-0-60-times/)

These pages were read through a summarising tool, not checked line by line
against the originals. The EPA figures were read from the file itself.

The validator warns that the front springs rest on their bump stops at rest
(84 mm static compression against 60 mm of travel). Four of the six presets
raise the same warning; `checkSetup` raises none.

## Driving it

Pick "cupRoadster (test car)" in the sandbox's car list. It is drawn with
the sports car's model. The gearbox is manual and starts in neutral: E and Q
or the paddles shift, with no clutch needed.
