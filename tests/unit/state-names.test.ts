import { describe, expect, it } from 'vitest'
import { readStates, statesOf } from '../../src/renderer/editor/state-names'

const read = (text: string) => { const r = readStates(text); return r && [Object.fromEntries(r.names), r.width] }

describe('The names of states', () => {
  it('are read from Verilog', () => {
    expect(read('localparam IDLE = 0, READ = 1;')).toEqual([{ 0: 'IDLE', 1: 'READ' }, null])
    expect(read("localparam [2:0] IDLE = 3'd0, // 空闲\n  READ = 3'b001,\n  /* x = 9, */ DONE = 3'h4;")).toEqual([{ 0: 'IDLE', 1: 'READ', 4: 'DONE' }, 3])
    expect(read("localparam S_A = 4'b0001;\nlocalparam S_B = 4'b0010;\nparameter S_C = 4'b0100;")).toEqual([{ 1: 'S_A', 2: 'S_B', 4: 'S_C' }, 4])
    expect(read("module m #(parameter IDLE = 2'd0, parameter RUN = 2'd1) (input clk);")).toEqual([{ 0: 'IDLE', 1: 'RUN' }, 2])
    expect(read("`define ST_IDLE 4'h0\n`define ST_LONG 16'hFF_0A\n")).toEqual([{ 0: 'ST_IDLE', 65290: 'ST_LONG' }, null])
    expect(read('localparam A = 0, B = A + 1, C = 1 << 3;')).toEqual([{ 0: 'A', 1: 'B', 8: 'C' }, null])
  })
  it('are read from SystemVerilog, where they count by themselves', () => {
    expect(read("typedef enum logic [1:0] {IDLE, READ = 2'b10, DONE} state_t;")).toEqual([{ 0: 'IDLE', 2: 'READ', 3: 'DONE' }, 2])
    expect(read('enum { A, B, C } s;')).toEqual([{ 0: 'A', 1: 'B', 2: 'C' }, null])
  })
  it('are read from VHDL', () => {
    expect(read('type state_t is (idle, start_bit, data_bits); -- drei')).toEqual([{ 0: 'idle', 1: 'start_bit', 2: 'data_bits' }, null])
    expect(read('constant IDLE : std_logic_vector(2 downto 0) := "001";\nconstant RUN : std_logic_vector(2 downto 0) := "010";')).toEqual([{ 1: 'IDLE', 2: 'RUN' }, 3])
    expect(read('constant A : unsigned(7 downto 0) := x"1F";\nconstant B : integer := 16#20#;')).toEqual([{ 31: 'A', 32: 'B' }, null])
  })
  it('are read from a plain list', () => {
    expect(read('IDLE = 0, READ = 1')).toEqual([{ 0: 'IDLE', 1: 'READ' }, null])
    expect(read('0: IDLE\n1: READ\n0x1f: DONE')).toEqual([{ 0: 'IDLE', 1: 'READ', 31: 'DONE' }, null])
    expect(read('IDLE: 0\nREAD: 1')).toEqual([{ 0: 'IDLE', 1: 'READ' }, null])
  })
  it('are none in other text, and one for each value', () => {
    for (const text of ['', 'hello', 'assign a = b;', 'localparam X = FOO;', '123']) expect(readStates(text), text).toBeNull()
    expect(read('localparam WIDTH = 1;\nlocalparam IDLE = 0, READ = 1;')).toEqual([{ 0: 'IDLE', 1: 'READ' }, null])
    expect(readStates('localparam A = 0, B = 0;')!.double).toEqual([['B', 'A']])
  })
  it('are for the signals that are called like a state, or for the only one it can be', () => {
    const on = (names: string[], text = "localparam A = 3'd0, B = 3'd5;") => statesOf(names.map((n) => { const [name, width] = n.split('/'); return { name, width: Number(width) } }), readStates(text)!).map((s) => s.name)
    expect(on(['clk/1', 'cur_state[2:0]/3', 'next_state[2:0]/3', 'data[7:0]/8'])).toEqual(['cur_state[2:0]', 'next_state[2:0]'])
    expect(on(['cs/3', 'ns/3', 'cnt/3'])).toEqual(['cs', 'ns'])
    expect(on(['clk/1', 'data/8', 'phase/3'])).toEqual(['phase'])
    expect(on(['a/3', 'b/3'])).toEqual([])
    expect(on(['clk/1', 'x/8'])).toEqual(['x'])
    // Too narrow for a 5.
    expect(on(['state/2', 'x/8'])).toEqual(['x'])
    expect(on(['news/8', 'insect/8', 'first/8'])).toEqual([])
  })
})
