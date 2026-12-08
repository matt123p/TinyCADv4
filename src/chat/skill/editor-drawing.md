# Drawing mode

Create and edit the current drawing in place, preserving existing sheets, symbols, values and wiring. Never replace a populated circuit merely to add a component.

## Plan the schematic sheets

Use one sheet for a compact circuit. Use named schematic sheets when the user requests them, when a design has distinct functional blocks that are easier to follow separately, or when one sheet would crowd the wiring and labels. Reuse an existing relevant sheet. Keep tightly coupled circuitry together, such as an IC and its local feedback or decoupling. Choose short names such as Power, Controller or I/O that reflect the actual circuit.

To add a sheet, use `read_drawing(format:"xml")` once and apply an exact `edit_drawing` patch at that revision. Insert a sibling `<TinyCAD><NAME>Power</NAME></TinyCAD>` in the sheet sequence inside `<TinyCADSheets>`, before document-level settings and netlist types. Preserve existing sheets, identities and settings. Pass the new sheet number to subsequent tools. If the sheet number is unclear, look it up with `drawing_context`.

For a signal shared by two sheets, use the same native label on both intended wires. Verify cross-sheet connections with a focused `read_drawing` net lookup. Preserve existing supply and ground names.

## Build and verify

1. Use the sheet shown in the active editor reference or the latest edit receipt. If a known component was deleted, restore just that part and its requested connections using the last confirmed design and pinout. Inspect only the details needed to avoid duplicating a part or changing unrelated wiring.
2. Put suitable library and generated componentIds together in one `place_from_library` call, even for a single part. Direct placement may omit baseRevision if none has been established. Use the placement receipt for references, pins and the next revision. For SPICE sources and probes, use `place_spice_control`.
3. Wire the circuit in one `wire_connections` batch using reference and physical pin pairs. TinyCAD computes routes and junctions. Add native power markers with the power option, using 0 for SPICE ground. Use small XML fragments for annotations and other objects with no direct tool.
4. Use one check that answers a remaining question, such as a focused `read_drawing` view for uncertain connectivity. Use `auto_layout` when the drawing needs cleanup. Once receipts confirm the requested work, reply with the result. If an edit failed, fix the specific failure or report it with the completed work.
