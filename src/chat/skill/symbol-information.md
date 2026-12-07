# BOM and PCB symbol information

Use the exact attribute names `Vendor`, `SKU`, `Price`, `Web Link`, `Purchasing Notes`, and `Manufacturer Part Number` for BOM information. The supplier's catalogue SKU and the manufacturer's part number are separate fields. Use the unit price as a decimal with a point and the direct product URL. TinyCAD ignores currency prefixes in prices and multiplies the numeric price by quantity. Keep all prices for a BOM in the same currency. Preserve existing values wherever the user has requested no change. Use blank values for explicitly requested placeholders and leave unverified purchasing details unspecified.

Use `Package` for the PCB footprint identifier exported by TinyCAD's PADS, Eagle and Protel netlists. Preserve the exact identifier used by the target PCB library. Confirm the package variant, dimensions and physical pin-to-pad numbering from the supplied footprint or other applicable evidence before selecting one. A generic schematic symbol can fit several footprint variants. Ask for the intended footprint or leave the requested field blank when the evidence is insufficient.

## Update placed parts

1. Call `read_metadata` to identify the exact reference, one-based sheet, existing fields, and revision. Check the placed part's value and package variant before looking for a matching supplier listing.
2. When the user asks for web research and `web_search` is available, look up the exact part or verified equivalent in supplier and manufacturer sources. Record the supplier, catalogue SKU, unit price and direct product URL from the listing. Apply verified fields even if other requested details are unavailable.
3. Call `update_part_attributes` with `baseRevision` and a `parts` array. Each entry specifies `reference`, `sheet`, and the fields to update from `vendor`, `sku`, `unitPrice`, `productUrl`, and `package`. Omit fields that should retain their current values. Include an empty string only when the user explicitly requests a blank. Group verified edits in one call when practical and use the returned revision for any following batch.
4. After the tool reports `applied=true`, verify the updated fields with `read_metadata` and report what changed, the sources consulted, and details that could not be verified.

To edit `Purchasing Notes` or `Manufacturer Part Number` on a placed part, pass those fields through `set_symbol_information` with the exact reference and sheet.

## Update reusable library symbols

For the active reusable library symbol, use `set_symbol_information` with `baseRevision` and an `information` list of `{name, value}` entries. For new library symbols, use that list on each relevant item in `add_library_components`. Verify the requested fields with `read_library`. Library attributes supply defaults for future placements.

Keep drawing exports, PCB layout and artwork edits for requests that ask for them.
