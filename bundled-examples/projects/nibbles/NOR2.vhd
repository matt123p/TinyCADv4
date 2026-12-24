library ieee;
use ieee.std_logic_1164.all;

entity NOR2 is
	port(A, B: in std_logic; Y: out std_logic);
end NOR2;

architecture structural of NOR2 is
begin
	Y <= A nor B;
end structural;
