library ieee;
use ieee.std_logic_1164.all;

entity AdderBit is
  port (
    A, B, CARRY_IN : in std_logic;
    SUM, CARRY_OUT : out std_logic
  );
end AdderBit;

architecture structural of AdderBit is
  component FullAdder
    port (
      X, Y, CI : in std_logic;
      O, CO : out std_logic
    );
  end component;
begin
  BitAdder : FullAdder port map (X => A, Y => B, CI => CARRY_IN, O => SUM, CO => CARRY_OUT);
end structural;
