library ieee;
use ieee.std_logic_1164.all;

entity XOR2 is
	port(A, B: in std_logic; Y: out std_logic);
end XOR2;

architecture structural of XOR2 is
begin
	Y <= A xor B;
end structural;
