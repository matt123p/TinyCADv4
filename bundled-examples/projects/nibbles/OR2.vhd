library ieee;
use ieee.std_logic_1164.all;

entity OR2 is
	port(A, B: in std_logic; Y: out std_logic);
end OR2;

architecture structural of OR2 is
begin
	Y <= A or B;
end structural;
