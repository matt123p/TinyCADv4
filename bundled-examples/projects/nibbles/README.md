# Nibbles, a 4-bit VHDL processor

Nibbles is a small processor built from schematics and handwritten VHDL. Its datapath contains a four-register file, an arithmetic and logic unit, a shifter, and data memory. The control unit decodes instructions, updates the program counter, and selects datapath operations. The instruction ROM supplies a sample program.

Open the example as a project. TinyCAD starts with **DataPath.dsn**. Open **ControlUnit.dsn** to follow the instruction and control signals, or **Adder4.dsn** and **FullAdder.dsn** to trace the carry chain down to individual gates.

## Regenerate and simulate

1. Open each of the 14 `.dsn` schematics from **Project Files** and choose **Create VHDL file** from the **Generate** menu. TinyCAD creates the `output` folder when needed and writes one `.vhdl` file per schematic. Confirm the replacement when regenerating an existing file.
2. From the local project folder, run these commands with GHDL installed. For a cloud project, download the project files to a local folder first.

   ```sh
   ghdl -a --std=08 *.vhd output/*.vhdl
   ghdl -e --std=08 Simulate_CPU
   ghdl -r --std=08 Simulate_CPU --stop-time=50us --vcd=Simulate.vcd
   ```

3. Open `Simulate.vcd` in a waveform viewer such as GTKWave. Start with `Simulate_CPU.clock` and `Simulate_CPU.data`, then expand `CPU0` to see the datapath and control signals.

The project includes the handwritten CPU wrapper, testbench, memory, control logic, and primitives. To change the generated-file destination, edit `vhdlOutputFolder` in `Nibbles.tcproject` and use a folder name directly under the project root. Update the GHDL command to match.

## Symbols in this project

The bundled **Digital logic** library supplies the AND, OR, XOR, NAND, NOR, inverter, buffer, 1-bit full adder and 2-to-1 multiplexer artwork and pin definitions. The hidden **VHDL Component** field specifies each implementation entity. `AdderBit.vhd` and `MuxBit.vhd` adapt the bundled symbols' pin names to the schematic-generated full adder and multiplexer. The bundled symbols' hidden power pins are SPICE terminals and don’t become VHDL ports.

| Bundled Digital logic symbol | Library NameID / SymbolID | VHDL entity |
| --- | --- | --- |
| NAND gate, 2-input | 1 / 1 | `NAND2` |
| 1-bit full adder | 2 / 2 | `AdderBit` |
| 2-to-1 multiplexer | 5 / 5 | `MuxBit` |
| AND gate, 2-input | 10 / 10 | `AND2` |
| Logic buffer | 11 / 11 | `BUF` |
| NOR gate, 2-input | 12 / 12 | `NOR2` |
| NOT gate / inverter | 13 / 13 | `NOT1` |
| OR gate, 2-input | 14 / 14 | `OR2` |
| XOR gate, 2-input | 16 / 16 | `XOR2` |

The project embeds the original `INPUT` and `OUTPUT` port markers and the `ZERO` constant. It also embeds the original interfaces for the multi-bit registers, multiplexers and buffers, arithmetic and logic blocks, register file, decoder, shifter, memory, program counter, jump logic and state register. The standard library has no matching interfaces for those blocks. In particular, its scalar 2-to-4 decoder has an explicit enable and a different interface from the legacy two-bit select block. All embedded definitions travel with the drawing, so the project needs no separate symbol-library installation.

TinyCAD's general-purpose drawing checks can flag named bus taps and unpowered SPICE terminals in this digital example. The VHDL simulation uses the named bus bits and the supplied entity implementations.
