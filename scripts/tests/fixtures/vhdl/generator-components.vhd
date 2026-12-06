library ieee;
use ieee.std_logic_1164.all;

entity Logic is
  port (A, B : in std_logic; Y, Unused : out std_logic);
end entity;

architecture test of Logic is
begin
  Y <= A xor B;
  Unused <= '1';
end architecture;

library ieee;
use ieee.std_logic_1164.all;

entity SpecialPins is
  port (D : in std_logic; T, C, E : out std_logic; B : inout std_logic);
end entity;

architecture test of SpecialPins is
begin
  T <= D;
  C <= 'Z';
  E <= 'Z';
  B <= '0';
end architecture;

library ieee;
use ieee.std_logic_1164.all;

entity SingleBitVector is
  port (A : in std_logic_vector(3 downto 3); Y : out std_logic_vector(7 downto 7));
end entity;

architecture test of SingleBitVector is
begin
  Y(7) <= A(3);
end architecture;
