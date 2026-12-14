library ieee;
use ieee.std_logic_1164.all;
use std.env.all;

entity generator_check is
end entity;

architecture test of generator_check is
  signal bus_in, copy_a, copy_b : std_logic_vector(0 to 3);
  signal enable, result, scalar_out : std_logic;
  signal one_bit : std_logic_vector(5 downto 5);
begin
  dut : entity work.Wiring
    port map (
      InputBus => bus_in, Enable => enable, n04 => '0',
      copy => copy_a, \second-copy\ => copy_b, Result => result, OneBit => one_bit, Scalar => scalar_out
    );
  no_ports : entity work.Empty;
  keyword : entity work.\select\;

  process
  begin
    bus_in <= "0011";
    enable <= '0';
    wait for 1 ns;
    assert copy_a = "0011" and copy_b = "0011" and result = '1'
      report "Bus fanout or first bit-tap mapping failed" severity failure;
    assert one_bit(5) = '0' and scalar_out = '0' report "Single-bit vector mapping failed" severity failure;
    bus_in <= "1001";
    enable <= '1';
    wait for 1 ns;
    assert copy_a = "1001" and copy_b = "1001" and result = '0'
      report "Bus fanout or second bit-tap mapping failed" severity failure;
    assert one_bit(5) = '1' and scalar_out = '1' report "Scalar output mapping failed" severity failure;
    finish;
    wait;
  end process;
end architecture;
