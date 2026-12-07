# Drawing mode

Create and edit the current drawing in place, preserving existing sheets, symbols, values and wiring. Never replace a populated circuit merely to add a component.

## Plan the schematic sheets

Use one sheet for a compact circuit. Use named schematic sheets when the user requests them, when a design has distinct functional blocks that are easier to follow separately, or when one sheet would crowd the wiring and labels. Reuse an existing relevant sheet. Keep tightly coupled circuitry together, such as an IC and its local feedback or decoupling. Choose short names such as Power, Controller or I/O that reflect the actual circuit.

To add a sheet, read the live XML with `read_drawing` and use an exact `edit_drawing` patch at the current revision. Insert a sibling `<TinyCAD><NAME>Power</NAME></TinyCAD>` in the sheet sequence inside `<TinyCADSheets>`, before document-level settings and netlist types. Preserve existing sheets, identities and settings. Reread metadata, then pass the intended sheet explicitly to placement, wiring, layout and rendering tools. If the document mixes ordinary, hierarchical or simulation sheets, confirm the target by name and preview before editing. Use an exact XML patch against the named sheet when the tool's index is ambiguous.

For a signal shared by two sheets, connect native LABEL anchors to the intended wires on both sheets and use exactly the same name. Give unrelated signals distinct names. Keep established supply and ground naming across the drawing using native POWER objects. Verify cross-sheet endpoints in `read_netlist`, run `validate_drawing`, and render each affected schematic sheet.

## Build and verify

1. Get the revision and sheet with `drawing_context` when needed. Plan the topology, supplies, values and package-specific pins. Search each distinct component kind.
2. Place all suitable components for a sheet in one `place_from_library` call using IDs from search. Choose positions in functional blocks. Use the placement receipt for references, pins and the next revision. For SPICE sources and probes, use `place_spice_control`.
3. Wire the circuit in one `wire_connections` batch using reference and physical pin pairs. TinyCAD computes routes and junctions. Add native power markers with the power option, using 0 for SPICE ground. Use small XML fragments for annotations and other objects with no direct tool.
4. Check the resulting connectivity once with `read_netlist` or validate the design as needed. Use `auto_layout` when the drawing needs cleanup and inspect its receipt. Render after final placement or routing when a visual check will help. Repeat only the check that a correction invalidated.
