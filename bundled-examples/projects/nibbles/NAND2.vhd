library ieee;
use ieee.std_logic_1164.all;

entity NAND2 is
	port(A, B: in std_logic; Y: out std_logic);
end NAND2;

architecture structural of NAND2 is
begin
	Y <= A nand B;
end structural;
