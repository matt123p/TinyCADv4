library ieee;
use ieee.std_logic_1164.all;

entity MuxBit is
  port (
    D0, D1, \SELECT\ : in std_logic;
    Y : out std_logic
  );
end MuxBit;

architecture structural of MuxBit is
  component MUX2to1
    port (
      A, B, S : in std_logic;
      O : out std_logic
    );
  end component;
begin
  BitMux : MUX2to1 port map (A => D0, B => D1, S => \SELECT\, O => Y);
end structural;
