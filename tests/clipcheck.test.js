import test from "node:test";
import assert from "node:assert/strict";
import { checkClip, summarize } from "../src/index.js";

const good = { width: 1080, height: 1920, fps: 30, durationSec: 42,
  loudnessLufs: -14, truePeakDb: -1.5, silence: [], black: [],
  hook: { firstFrameBlack: false, silentStartSec: 0, textBox: { x: .1, y: .3, w: .7, h: .1 } } };

test("clean clip passes", () => assert.deepEqual(checkClip(good), []));
test("flags landscape, quiet, clipping", () => {
  const ids = checkClip({ ...good, width: 1920, height: 1080, loudnessLufs: -24, truePeakDb: 0 }).map(f => f.ruleId);
  assert.ok(ids.includes("aspect") && ids.includes("loudness") && ids.includes("true-peak"));
});
test("flags silence, black, hook, safe-zone", () => {
  const ids = checkClip({ ...good, silence: [{ start: 5, end: 7 }], black: [{ start: 0, end: 1 }],
    hook: { firstFrameBlack: true, silentStartSec: 2, textBox: { x: .02, y: .9, w: .9, h: .08 } } }).map(f => f.ruleId);
  for (const id of ["silence", "black-frames", "hook", "safe-zone"]) assert.ok(ids.includes(id), id);
});
test("summary counts errors", () => {
  const s = summarize(checkClip({ ...good, truePeakDb: 0 }));
  assert.equal(s.ok, false); assert.equal(s.errors, 1);
});
