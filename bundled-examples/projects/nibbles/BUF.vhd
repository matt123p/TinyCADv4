library ieee;
use ieee.std_logic_1164.all;

entity BUF is
	port(A: in std_logic; Y: out std_logic);
end BUF;

architecture structural of BUF is
begin
	Y <= A;
end structural;
