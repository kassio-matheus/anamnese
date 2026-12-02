import assert from "node:assert/strict";
import { test } from "node:test";
import { positionBox } from "../web/chat-position.js";

test("the movable assistant stays in bounds while resizing from either side", () => {
  const viewport = { width: 1000, height: 800 };
  const box = { x: 200, y: 100, width: 600, height: 500 };
  assert.deepEqual(positionBox(box, "move", 900, -900, viewport), {
    x: 394,
    y: 6,
    width: 600,
    height: 500,
  });
  assert.deepEqual(positionBox(box, "nw", -100, -60, viewport), {
    x: 100,
    y: 40,
    width: 700,
    height: 560,
  });
  assert.deepEqual(positionBox(box, "se", -900, -900, viewport), {
    x: 200,
    y: 100,
    width: 350,
    height: 380,
  });
});
