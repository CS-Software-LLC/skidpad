---
"@skidpad/core": minor
---

The automatic can kick down (ADR-0059), off by default. With `transmission.kickdownAt` set and the pedal on the floor, it takes the lower gear that pulls hardest in one shift, as long as that gear stays below this fraction of redline. A racing car no longer sits in a tall gear out of a slow corner or up a hill.

physics: none unless `kickdownAt` is set; every preset and validation figure is unchanged.
