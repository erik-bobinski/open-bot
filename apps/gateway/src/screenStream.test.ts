import { describe, expect, it } from "vite-plus/test";

import { AccessUnitSplitter } from "./screenStream.ts";

const nal = (type: number, body: Array<number>) => [0, 0, 0, 1, type, ...body];
const AUD = nal(0x09, [0xf0]);

describe("AccessUnitSplitter", () => {
  it("emits complete access units split on AUD and flags keyframes", () => {
    const out: Array<{ len: number; key: boolean }> = [];
    const s = new AccessUnitSplitter();
    const stream = Buffer.from([
      ...AUD,
      ...nal(0x67, [1, 2]),
      ...nal(0x68, [3]),
      ...nal(0x65, [9, 9, 9]), // SPS PPS IDR
      ...AUD,
      ...nal(0x41, [7, 7]), // P
      ...AUD,
      ...nal(0x41, [8]),
    ]);
    // feed in awkward chunks to exercise buffering across boundaries
    for (let i = 0; i < stream.length; i += 5)
      s.push(stream.subarray(i, i + 5), (au, key) => out.push({ len: au.length, key }));
    expect(out.map((o) => o.key)).toEqual([true, false]); // last AU stays buffered until the next AUD
    expect(out[0]!.len).toBe(AUD.length + 7 + 6 + 8);
  });
});
