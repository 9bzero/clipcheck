import test from "node:test";
import assert from "node:assert/strict";
import { scoreHook } from "../src/hook.js";
import { checkClip, PLATFORMS } from "../src/index.js";

const good = { width: 1080, height: 1920, fps: 30, durationSec: 42,
  loudnessLufs: -14, truePeakDb: -1.5, silence: [], black: [],
  hook: { firstFrameBlack: false, silentStartSec: 0,
          textBox: { x: .1, y: .3, w: .7, h: .1 },
          transcript: "Why does this mistake cost you views?",
          firstSpeechSec: 0.1, sceneCutsFirst3Sec: 2 } };

test("strong opening scores high with explained signals", () => {
  const r = scoreHook(good, "tiktok", PLATFORMS);
  assert.ok(r.score >= 85, `score ${r.score}`);
  assert.equal(r.grade, "strong");
  assert.ok(r.signals.every(s => s.detail && s.points <= s.max));
  assert.match(r.disclaimer, /not a prediction/);
});

test("black first frame + silent start scores poor", () => {
  const r = scoreHook({ ...good, loudnessLufs: -30, silence: [{ start: 0, end: 3 }],
    black: [{ start: 0, end: 2 }],
    hook: { firstFrameBlack: true, silentStartSec: 2.5 } }, "tiktok", PLATFORMS);
  assert.ok(r.score < 45, `score ${r.score}`);
});

test("unknown signals are excluded, coverage reported, empty probe is null", () => {
  const partial = scoreHook({ hook: { firstFrameBlack: false } });
  assert.equal(partial.score, 100);
  assert.ok(partial.coverage < 0.5);
  assert.equal(scoreHook({}).score, null);
  assert.equal(scoreHook({}).grade, "unknown");
});

test("arabic opening words match curiosity heuristics", () => {
  const r = scoreHook({ hook: { transcript: "ليش هذا الخطأ يدمر مشاهداتك؟" } });
  const words = r.signals.find(s => s.id === "opening-words");
  assert.ok(words.points >= 8, JSON.stringify(words));
});

test("checkClip behaviour is unchanged by scoring", () => {
  assert.deepEqual(checkClip(good), []);
});
