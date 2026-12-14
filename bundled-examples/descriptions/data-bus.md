# Eight-bit data bus

Follow the eight wires from **J1** at the top left. They join the red **DATA[7:0]** bus through short diagonal **bus entries**. One line crosses the sheet, then fans out into eight wires at **J2** at the bottom right.

The bus groups the signals visually. Matching wire labels make the electrical connections, so **D0** through **D7** remain eight separate nets.

## Trace a signal

1. Find **D0** at pin 1 of **J1**. Follow its wire to the first bus entry.
2. Follow the bus across the sheet and down to the first entry on the right. Find **D0** at pin 1 of **J2**. Select **D0** in the Netlist Editor to highlight both wires.
3. Repeat with **D7**. Only pin 8 of each connector belongs to this net.

## Try changing a label

Use **Save As** to make a copy. Rename just the **D0** label at J2 to **TEST** and inspect the nets again. The two pins now belong to separate nets even though the bus still looks the same. Use **Undo** to reconnect them.
