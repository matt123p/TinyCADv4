library ieee;
use ieee.std_logic_1164.all;
use ieee.numeric_std.all;
use std.env.all;

entity nibbles_check is
end entity;

architecture test of nibbles_check is
  signal a, b, sum : std_logic_vector(3 downto 0);
  signal carry_in, carry_out, overflow : std_logic;
  signal clock : std_logic := '0';
  signal data : std_logic_vector(3 downto 0);
  signal adder_done, cpu_done : boolean := false;
begin
  adder : entity work.Adder4
    port map (A => a, B => b, Ci => carry_in, Co => carry_out, O => sum, V => overflow);
  processor : entity work.CPU
    port map (CLK => clock, Data => data);

  clock <= not clock after 50 ns;

  process
    variable expected : unsigned(4 downto 0);
    variable signed_sum : integer;
  begin
    for x in 0 to 15 loop
      for y in 0 to 15 loop
        for carry in 0 to 1 loop
          a <= std_logic_vector(to_unsigned(x, a'length));
          b <= std_logic_vector(to_unsigned(y, b'length));
          carry_in <= '1' when carry = 1 else '0';
          wait for 1 ns;
          expected := to_unsigned(x + y + carry, expected'length);
          signed_sum := to_integer(signed(a)) + to_integer(signed(b)) + carry;
          assert unsigned(carry_out & sum) = expected
            report "Adder4 sum or carry mismatch" severity failure;
          assert (overflow = '1' and (signed_sum < -8 or signed_sum > 7))
              or (overflow = '0' and signed_sum >= -8 and signed_sum <= 7)
            report "Adder4 overflow mismatch" severity failure;
        end loop;
      end loop;
    end loop;
    adder_done <= true;
    wait;
  end process;

  process
  begin
    -- The ROM's sample program reads back the sorted memory. Sample after settling.
    wait for 37.8 us;
    for expected in 1 to 15 loop
      assert unsigned(data) = expected
        report "Nibbles sorted readback mismatch" severity failure;
      wait for 500 ns;
    end loop;
    cpu_done <= true;
    wait;
  end process;

  process
  begin
    wait for 50 us;
    assert adder_done and cpu_done report "Nibbles checks did not finish" severity failure;
    finish;
    wait;
  end process;
end architecture;
