# Classroom LED board

Open the `Exercise` folder as a project to place and route a 5 V LED indicator. The project contains the schematic and a two-layer board with the three device mappings already applied. Open the `Reference` folder to compare with a placed and routed version. Copy the entire project folder before editing. The boards embed their footprints and STEP models for offline use.

| Reference | Part | Reference placement (X, Y, rotation) | Assembly check |
| --- | --- | --- | --- |
| J1 | JST B2B-XH-A, two-pin connector | 7 mm, 9 mm, 90° | Pin 1 is 5 V. Pin 2 is ground. Check the harness polarity before connecting it. |
| R1 | 330 Ω axial resistor, 7.62 mm lead spacing | 18 mm, 7.75 mm, 0° | Check lead fit at actual size. Either resistor orientation works. |
| D1 | 5 mm red through-hole LED, 2.54 mm lead spacing | 30 mm, 7.75 mm, 180° | Match the actual LED cathode to pad 1 and the marked end on the board. |

1. Open **LED.dzn** and trace the three nets. **5V** joins J1.1 to R1.1, **LED_A** joins R1.2 to D1.2, and **GND** joins D1.1 to J1.2.
2. Open the **LED operating point** sheet and choose **Run**. The two measurements show forward voltage and the series current through R1. The reference model gives about 1.903 V and 9.39 mA at 330 Ω. Change the **Value** field of R1 to `470` and run again. The current should drop to about 6.63 mA. Restore `330` before working with the reference PCB. The simulation uses TinyCAD’s built-in DC Source V1 set to 5 V and an illustrative red LED model. J1 is the physical power connector. R1 and D1 use artwork from the bundled SPICE essentials library. D1 retains the PCB footprint’s cathode on pin 1.
3. Open **LED.dpn**. Choose **Libraries** and **Unplaced** on the left. Select J1, choose **Place on board**, press **R** once, then click the board. Place R1 and D1 the same way with the rotations in the table. Select each component to edit its position below the drawing.
4. Click J1.1 and then R1.1 to draw 5V. Choose **Connections → Auto-route remaining**. Inspect the two proposed joins and choose **Keep routes**. Undo once to leave just the power track. Redo to restore both joins, save and reopen.
5. To draw everything by hand instead, join R1.2 to D1.2. Join J1.2 to D1.1 with bends near (7, 16) and (31.27, 16) mm. The circuit labels this return `GND` and the board lists it as net `0`. The reference uses 0.50 mm top-layer tracks.
6. Choose **Check board**. The supplied reference has four silkscreen clearance findings even with every pad connected. Select a finding, drag the reference lettering away from the solder-mask openings and recheck. Repeat for the remaining findings. In **Fabrication** under **Manufacturing preview**, inspect both copper layers, the outline and all six drill openings.
7. Print the assembly drawing at 100% and measure its 10 mm mark. Compare the actual parts against the printed pattern before ordering or assembling a physical sample.

The supplied reference is an exercise with unresolved artwork findings. Its operating point was checked with the native ngspice engine. Physical board and print qualification are pending.

Regenerate the two folders and recheck their reference output from the repository root.

```sh
node scripts/pcb/led-classroom-project.mjs /tmp/tinycad-led-lesson
```

Add `--verify-native` when the native ngspice engine has been built. This also checks both measurements against the model and the 5 V supply.

## Verify drawing and manufacturing output

The browser tests exercise placement and manual routing on the project and mixed routing on a copy of the placed board. The CAM test verifies the four findings, moves the lettering on temporary copies, independently routes each copy and checks both releases with Gerbonara 1.6.3. Set `PYTHON` to a Python executable with Gerbonara installed.

```sh
npm run test:layout:browser -- project-hierarchy.spec.mjs pcb-autoroute.spec.mjs -g 'PCB preview|manual 5V|Check groups'
node scripts/pcb/check-routing-cam.mjs
```

See the [verification log](../../../docs/pcb-drawing-first/verification.md) for the measured results and remaining platform checks.
