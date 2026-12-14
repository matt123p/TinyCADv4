# Drawing mode

Create and edit the current drawing in place, preserving existing sheets, symbols, values and wiring. Never replace a populated circuit merely to add a component.

## Plan the schematic sheets

Use one sheet for a compact circuit. Use named schematic sheets when the user requests them, when a design has distinct functional blocks that are easier to follow separately, or when one sheet would crowd the wiring and labels. Reuse an existing relevant sheet. Keep tightly coupled circuitry together, such as an IC and its local feedback or decoupling. Choose short names such as Power, Controller or I/O that reflect the actual circuit.

To add a sheet, use `read_drawing(format:"xml")` once and apply an exact `edit_drawing` patch at that revision. Insert a sibling `<TinyCAD><NAME>Power</NAME></TinyCAD>` in the sheet sequence inside `<TinyCADSheets>`, before document-level settings and netlist types. Preserve existing sheets, identities and settings. Pass the new sheet number to subsequent tools. If the sheet number is unclear, look it up with `drawing_context`.

For a signal shared by two sheets, use the same native label on both intended wires. Verify cross-sheet connections with a focused `read_drawing` net lookup. Preserve existing supply and ground names.

## Build and verify

1. Use the sheet shown in the active editor reference or the latest edit receipt. If a known component was deleted, restore just that part and its requested connections using the last confirmed design and pinout. Inspect only the details needed to avoid duplicating a part or changing unrelated wiring.
2. When the parts and connections are known, use one `build_circuit` call with componentIds from library search, `create_ic_symbol` or `store_component`, explicit references, compass positions and physical pin groups. It spaces the symbols, routes and verifies the nets, then tidies the group in Maximum mode. Use `place_from_library` for separate placement and `place_spice_control` for native SPICE sources and probes. Supply `value` during placement for known component values such as `430` or `100n`.
3. For separate placement, wire the circuit in one `wire_connections` batch using reference and physical pin pairs. The router leaves pins outward, goes around symbol bodies and places junctions. Add native power markers with the power option, using 0 for SPICE ground. If routing is blocked, adjust spacing or address the reported endpoint before retrying. Use small XML fragments for annotations and other objects with no direct tool.
4. After separate placements and wiring, call `auto_layout` with no arguments once to tidy those additions. A successful `build_circuit` has already run layout for its group. Use one check for any remaining question, such as a focused `read_drawing` for uncertain connectivity. Once the receipts confirm the requested work, reply with the result.

To repair existing routes on a sheet, use `auto_layout` with `scope: "sheet"`. It can reroute wires that point into pins or cross symbol bodies while checking connectivity.

## Change existing parts

Batch resistor, capacitor and other component values in `set_component_values` using references or ID aliases you already have. Pass `value` for the instance Value field used by SPICE templates. Supply `name` only when the displayed Name should change too. Use the latest successful edit receipt for the revision or omit it for known targets. An already-set result completes the value edit.

Reserve `edit_drawing` for changes without a direct tool. XML mode returns the full document even when a sheet, area or reference is supplied. If an exact patch finds zero or multiple matches, use a direct tool when available. For a necessary XML patch, use a unique fragment from the current revision. Avoid repeating a failed patch or reading the same XML again without a new edit or a specific missing detail.
