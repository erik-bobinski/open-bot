import { describe, expect, it } from "vite-plus/test";

import { parsePlace, placeOn, type Place } from "./windowPlace.ts";

const laptop = { x: 0, y: 30, width: 1440, height: 840 };
const beside = { x: 1440, y: 0, width: 1920, height: 1080 };
const at = (x: number, y: number): Place => ({ x, y, width: 1000, height: 640, maximized: false });

describe("the window's place", () => {
  it("is kept while a screen shows it", () => {
    expect(placeOn(at(200, 120), [laptop])).toEqual(at(200, 120));
    expect(placeOn(at(1700, 100), [laptop, beside])).toEqual(at(1700, 100));
    expect(placeOn(at(-800, 100), [laptop])).toEqual(at(-800, 100)); // 200 px still there
  });
  it("is forgotten when the window couldn't be reached there", () => {
    expect(placeOn(at(1700, 100), [laptop])).toBeNull(); // the second screen is gone
    expect(placeOn(at(-950, 100), [laptop])).toBeNull();
    expect(placeOn(at(200, 860), [laptop])).toBeNull();
    expect(placeOn(at(200, -400), [laptop])).toBeNull(); // its top edge is above the screen
    expect(placeOn(null, [laptop])).toBeNull();
  });
  it("is read from what was saved, and nothing else", () => {
    expect(parsePlace(JSON.stringify(at(1, 2)))).toEqual(at(1, 2));
    expect(parsePlace('{"x":1,"y":2,"width":3}')).toBeNull();
    expect(parsePlace("null")).toBeNull();
    expect(parsePlace("not json")).toBeNull();
  });
});
