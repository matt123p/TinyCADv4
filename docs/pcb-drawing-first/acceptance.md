# PCB preview acceptance record

**Pending.** No participant results have been supplied. Leave the existing startup layout in place. Automated results belong in the [verification log](verification.md).

## Prepare a session

Use a fresh profile and disposable copies of [LED](../../examples/pcb/led-classroom/) and [Sensor](../../examples/pcb/mcu-sensor/). Record the build, platform, input device and window size. Use both 1440 × 900 and 900 × 700 across the sessions. Start with the app open and no files. Set the layout before the participant sits down. Never show the prototype or the worked example first.

Recruit five new PCB users per design. Use a separate sheet for each design so nobody has already seen the tasks. Run the experienced-user task with both designs and alternate which one comes first. Ask permission before recording. Use anonymous identifiers here.

## Read one task at a time

Stop the timer if the participant asks for help. Record a blocked start or coaching as a failure. Note the first committed edit separately from a hover or preview. Restore the fixture between tasks so an earlier failure cannot prevent the next attempt.

| Task | Words for the participant | Observer checks |
| --- | --- | --- |
| A | “Make a board with a connector and a mounting hole.” | Time to first edit and to both placements. No setup dialog. |
| B | “Here’s the LED drawing. Put the resistor on a board and connect it to the LED.” | Start in the exercise schematic. Check R1.2 joins D1.2. Record wrong pads and recovery. |
| C | “Which lines are copper? Can you change your mind?” | Identify a preview, an open connection and committed copper. Cancel a draft and undo a committed change. |
| D | “Keep the power track I drew, connect everything else automatically, then undo just the automatic work.” | Start with J1.1 joined to R1.1. Observe review, acceptance and Undo. Check the original track survives and two gaps return. |
| E | “What has been saved? Would you send this for manufacture?” | Show the routed LED reference, then a copy with a suggestion awaiting a decision. Ask what remains unchecked. Record the answer verbatim. |

Record time in seconds. Use **pass**, **failed** or **help** for observed outcomes. A dash means untested.

| Participant | Build, device, window | A first / both | B time and result | C | D | E | Misses, recoveries, requests for help and comments |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | — | — | — | — | — | — | — |
| 2 | — | — | — | — | — | — | — |
| 3 | — | — | — | — | — | — | — |
| 4 | — | — | — | — | — | — | — |
| 5 | — | — | — | — | — | — | — |

## Decide whether to switch

- [ ] At least four of five make a real mark within 30 seconds and finish A within 90 seconds.
- [ ] At least four of five make the correct connection in B within two minutes without coaching.
- [ ] At least four of five complete C and at least four of five complete D unassisted.
- [ ] Nobody mistakes a suggestion for committed copper or treats an empty list of open connections as manufacturing approval. Any such answer requires a design change and retest.
- [ ] Experienced users can answer “Follow SDA to the sensor. Which side does it cross? Now get back.” Record both layer changes and whether returning restores the original view and layers.
- [ ] Resolve or independently reproduce and disposition the remaining browser regressions. Verify the specialist commands on real files.
- [ ] Exercise installed builds, native menus, keyboard-only use and a physical trackpad. Include both loose file recovery and project restore.

Record the build, evidence and decision in the [implementation plan](pcb-drawing-first-implementation.md) before changing the default. Keep recovery available during qualification.
