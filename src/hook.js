// Deterministic hook scoring heuristics over probe data.
//
// This is NOT a model and NOT a view/retention prediction: it is a
// transparent weighted checklist over measurements you already have
// (first frame, early silence/black, loudness, safe zone) plus optional
// signals you may supply (opening transcript/caption, first-speech time,
// scene cuts / motion in the first 3 seconds). Every point is explained
// in `signals`, unknown signals are excluded and reported via
// `coverage`, and the score is renormalised over what was measured.

const CURIOSITY = [
  // English opening patterns that tend to state a payoff/question early.
  /\?/, /\bwhy\b/i, /\bhow\b/i, /\bstop\b/i, /\bnever\b/i, /\bmistake/i,
  /\bsecret/i, /\btruth\b/i, /\b\d+\b/, /\bbefore\b/i, /\bwatch\b/i,
  // Arabic equivalents (question words, negation, payoff words).
  /؟/, /لماذا|ليش|كيف|خطأ|سر|حقيقة|توقف|لا تسوي|قبل ما|شوف|انتبه/,
];

function overlapSec(intervals, from, to) {
  let total = 0;
  for (const s of intervals ?? []) {
    const start = Math.max(from, s?.start ?? 0);
    const end = Math.min(to, s?.end ?? 0);
    if (end > start) total += end - start;
  }
  return total;
}

/**
 * Score the opening hook of a probed clip, 0–100.
 *
 * @param {object} probe  Same probe object checkClip() takes. Optional
 *   extra signals: hook.transcript / hook.caption (opening words),
 *   hook.firstSpeechSec, hook.sceneCutsFirst3Sec, hook.motionScore (0–1).
 * @param {string} [platform]  For the safe-zone signal.
 * @param {object} [platforms]  Platform table (index.js passes its own to
 *   avoid a circular import; standalone callers may omit it).
 * @returns {{score:number|null, grade:string, coverage:number,
 *   signals:Array<{id:string,points:number,max:number,detail:string}>,
 *   disclaimer:string}}
 *   score is null when nothing measurable was supplied.
 */
export function scoreHook(probe, platform = "tiktok", platforms = {}) {
  const p = probe ?? {};
  const hook = p.hook ?? {};
  const signals = [];
  const add = (id, points, max, detail) =>
    signals.push({ id, points: Math.round(points * 10) / 10, max, detail });

  if (hook.firstFrameBlack !== undefined) {
    add("first-frame", hook.firstFrameBlack ? 0 : 20, 20,
      hook.firstFrameBlack ? "First frame is black." : "First frame is a real frame.");
  }
  const silentStart = hook.silentStartSec ?? (p.hasAudio === false ? undefined : undefined);
  if (silentStart !== undefined) {
    const pts = silentStart <= 0.2 ? 20 : silentStart >= 2 ? 0 : 20 * (1 - (silentStart - 0.2) / 1.8);
    add("audio-start", pts, 20, `Audio starts after ${silentStart}s of silence.`);
  } else if (p.hasAudio === false) {
    add("audio-start", 0, 20, "No audio track.");
  }
  if (Array.isArray(p.silence)) {
    const early = overlapSec(p.silence, 0, 3);
    add("early-silence", Math.max(0, 10 - early * 5), 10,
      `${early.toFixed(1)}s of silence inside the first 3s.`);
  }
  if (Array.isArray(p.black)) {
    const early = overlapSec(p.black, 0, 3);
    add("early-black", Math.max(0, 10 - early * 10), 10,
      `${early.toFixed(1)}s of black frames inside the first 3s.`);
  }
  if (p.loudnessLufs != null) {
    const d = Math.abs(p.loudnessLufs + 14);
    add("loudness", d <= 2 ? 10 : d >= 8 ? 0 : 10 * (1 - (d - 2) / 6), 10,
      `Integrated loudness ${p.loudnessLufs} LUFS (target ≈ -14).`);
  }
  const safe = platforms[platform]?.safe;
  if (safe && hook.textBox) {
    const { x, y, w, h } = hook.textBox;
    const inside = y >= safe.top && y + h <= 1 - safe.bottom && x >= safe.left && x + w <= 1 - safe.right;
    add("safe-zone", inside ? 10 : 0, 10,
      inside ? "Hook text is inside the platform safe zone." : "Hook text may sit under platform UI.");
  }
  const words = String(hook.transcript ?? hook.caption ?? "").trim();
  if (words) {
    const hits = CURIOSITY.filter((re) => re.test(words)).length;
    const wordCount = words.split(/\s+/).length;
    let pts = Math.min(12, hits * 4);
    if (wordCount >= 3 && wordCount <= 14) pts += 3; // a stated hook, not a paragraph
    add("opening-words", Math.min(15, pts), 15,
      `${hits} curiosity/payoff pattern(s) in the opening ${wordCount} word(s) (heuristic word list, EN+AR).`);
  }
  if (hook.firstSpeechSec !== undefined) {
    const t = hook.firstSpeechSec;
    add("first-speech", t <= 0.5 ? 5 : t >= 2 ? 0 : 5 * (1 - (t - 0.5) / 1.5), 5,
      `First speech at ${t}s.`);
  }
  if (hook.sceneCutsFirst3Sec !== undefined) {
    const n = hook.sceneCutsFirst3Sec;
    add("early-cuts", n >= 1 && n <= 4 ? 5 : n === 0 ? 2 : 3, 5,
      `${n} scene cut(s) in the first 3s.`);
  }
  if (hook.motionScore !== undefined) {
    const m = Math.min(1, Math.max(0, hook.motionScore));
    add("motion", m * 5, 5, `Supplied motion score ${m} (0–1).`);
  }

  const max = signals.reduce((a, s) => a + s.max, 0);
  const points = signals.reduce((a, s) => a + s.points, 0);
  const TOTAL_POSSIBLE = 110;
  const score = max === 0 ? null : Math.round((points / max) * 100);
  const grade = score === null ? "unknown"
    : score >= 85 ? "strong" : score >= 65 ? "ok" : score >= 45 ? "weak" : "poor";
  return {
    score,
    grade,
    coverage: Math.round((max / TOTAL_POSSIBLE) * 100) / 100,
    signals,
    disclaimer:
      "Heuristic checklist over probe measurements, not a model and not a prediction of views or retention.",
  };
}
