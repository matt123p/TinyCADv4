library ieee;
use ieee.std_logic_1164.all;

entity NOT1 is
	port(A: in std_logic; Y: out std_logic);
end NOT1;

architecture structural of NOT1 is
begin
	Y <= not A;
end structural;
