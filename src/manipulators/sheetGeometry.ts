import update from 'immutability-helper';
import { dsnSheet } from '../model/dsnDrawing';
import { DocItemTypes, dsnJunction, dsnWire } from '../model/dsnItem';
import { isFilled } from '../model/dsnTypeGuards';
import { get_global_id } from '../util/global_id';
import { updateAPFactory } from './updateFactory';
import { updateWire } from './updateWire';

export function rebuildHatches(sheet: dsnSheet): dsnSheet {
  let hatches = sheet.items
    .map((i) => (isFilled(i) ? i : null))
    .filter((i) => i?.hatch >= 0)
    .map((filled) => ({
      // ID for this hatch
      id: `hatch${filled.hatch}${filled.fill_colour}`,
      index: filled.hatch,
      color: filled.fill_colour,
    }));

  // Remove duplicates
  hatches = hatches.filter(
    (hatch, index) => index === hatches.findIndex((t) => t.id === hatch.id),
  );

  return update(sheet, {
    hatches: {
      $set: hatches,
    },
  });
}

export function tidyWires(sheet: dsnSheet): dsnSheet {
  let items = sheet.items.slice(0);
  let changed = false;

  // Search all wires and see if any other wires are near them
  let in_use_junctions: { [key: number]: boolean } = {};
  for (let i = 0; i < items.length; ++i) {
    const item1 = items[i];
    let splices = [];

    switch (item1.NodeName) {
      case DocItemTypes.Wire:
        const update_item1_wire = new updateWire(item1);
        if (update_item1_wire.is_zero_length()) {
          // Discard this wire
          splices.push(i);
          changed = true;
        } else {
          // We can start searching from one above
          // this item in the array
          let count = [0, 0];
          let connected_wire: dsnWire[] = [null, null];
          let connected_j: number[] = [null, null];
          let connected_point: { first: number; second: number }[] = [
            null,
            null,
          ];
          let junctions: number[][] = [[], []];
          let o = item1;
          let update_o_wire = new updateWire(o);
          for (let j = 0; j < items.length; ++j) {
            let item2 = items[j];
            switch (item2.NodeName) {
              case DocItemTypes.Wire:
                if (update_o_wire.is_contained(item2)) {
                  // Remove this wire because it is completely contained in another wire
                  splices.push(j);
                } else {
                  let oz = item2;
                  let done = true;
                  let update_oz_wire = new updateWire(oz);
                  do {
                    done = true;
                    let cp = update_o_wire.is_connected(oz);
                    if (cp != null) {
                      ++count[cp.first];
                      connected_wire[cp.first] = oz;
                      connected_j[cp.first] = j;
                      connected_point[cp.first] = cp;
                    } else {
                      for (let k = 0; k < 2; ++k) {
                        if (update_oz_wire.is_touching(o.d_points[k])) {
                          // This wire is touching another wire but not at it's end, so we need to split the
                          // wire here
                          let sw = update_oz_wire.split_wire_simple(
                            o.d_points[k],
                            items,
                          );
                          oz = sw.obj;
                          update_oz_wire = new updateWire(oz);
                          items = sw.items;
                          items[j] = oz;
                          done = false;
                          changed = true;
                        }
                      }
                    }
                  } while (!done);
                }
                break;
              case DocItemTypes.Junction:
                // Is there a junction here?
                let junction = item2;
                if (
                  junction.point[0] === o.d_points[0][0] &&
                  junction.point[1] === o.d_points[0][1]
                ) {
                  junctions[0].push(j);
                  in_use_junctions[junction._id] = true;
                } else if (
                  junction.point[0] === o.d_points[1][0] &&
                  junction.point[1] === o.d_points[1][1]
                ) {
                  junctions[1].push(j);
                  in_use_junctions[junction._id] = true;
                }
                break;
              case DocItemTypes.Power:
              case DocItemTypes.Symbol:
                let o2 = item2;
                const update_o2_ap = updateAPFactory(o2);
                let aps = update_o2_ap.active_points();

                // Is any active point here?
                for (let k = 0; k < aps.length; ++k) {
                  let p = aps[k];
                  if (
                    p[0] === o.d_points[0][0] &&
                    p[1] === o.d_points[0][1]
                  ) {
                    ++count[0];
                  } else if (
                    p[0] === o.d_points[1][0] &&
                    p[1] === o.d_points[1][1]
                  ) {
                    ++count[1];
                  } else if (update_o_wire.is_touching(p)) {
                    // split the wire here, because we have a touching point!
                    ({ items: items, obj: o } =
                      update_o_wire.split_wire_simple(p, items));
                    update_o_wire = new updateWire(o);
                    items[i] = o;
                    ++count[0];
                  }
                }
                break;
            }
          }

          // Is there only 1 extra wire joined to this point?
          for (let k = 0; k < 2; ++k) {
            let update_connected_wire = new updateWire(connected_wire[k]);
            if (
              count[k] === 1 &&
              connected_wire[k] &&
              ((update_o_wire.is_horizontal() &&
                update_connected_wire.is_horizontal()) ||
                (update_o_wire.is_vertical() &&
                  update_connected_wire.is_vertical()))
            ) {
              // Merge the two wires together
              items[i] = update_o_wire.merge_wire(
                connected_point[k],
                connected_wire[k],
              );

              // .. and discard the second wire
              splices.push(connected_j[k]);
              changed = true;
            }

            // Auto-placement of junctions
            if (count[k] <= 1 && junctions[k].length > 0) {
              // Remove all junctions at this spot
              for (let j = 0; j < junctions[k].length; ++j) {
                splices.push(junctions[k][j]);
              }
            } else if (count[k] > 1 && junctions[k].length === 0) {
              // Add a junction at this spot
              let new_junction: dsnJunction = {
                NodeName: DocItemTypes.Junction,
                _id: get_global_id(),
                point: o.d_points[k].slice(),
              };
              in_use_junctions[new_junction._id] = true;
              items.push(new_junction);
              changed = true;
            }
          }
        }
        break;
    }

    // Now action the splices (we sort the array so the largest index is deleted first)
    splices.sort((a: number, b: number) => {
      return b - a;
    });
    for (let j = 0; j < splices.length; ++j) {
      items.splice(splices[j], 1);
      changed = true;
      if (splices[j] >= i) {
        --i;
      }
    }
  }

  // Remove unused junctions
  for (let i = 0; i < items.length; ++i) {
    let o = items[i];
    if (o.NodeName === DocItemTypes.Junction) {
      if (!in_use_junctions[o._id]) {
        items.splice(i, 1);
        changed = true;
        --i;
      }
    }
  }

  if (changed) {
    return update(sheet, {
      items: { $set: items },
    });
  } else {
    return sheet;
  }
}
