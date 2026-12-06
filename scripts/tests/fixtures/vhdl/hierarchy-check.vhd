library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use std.env.all;

entity hierarchy_check is
end entity;

architecture test of hierarchy_check is
  signal inputs, outputs : std_logic_vector(1 downto 0);
begin
  dut : entity work.Linked
    port map (A0 => inputs(0), A1 => inputs(1), Y0 => outputs(0), Y1 => outputs(1));

  process
  begin
    for value in 0 to 3 loop
      inputs <= std_logic_vector(to_unsigned(value, inputs'length));
      wait for 1 ns;
      assert inputs = outputs report "Linked schematic ports are miswired" severity failure;
    end loop;
    finish;
    wait;
  end process;
end architecture;
