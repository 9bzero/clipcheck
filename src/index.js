import { scoreHook as scoreHookBase } from "./hook.js";

// Pure checks over probe data (ffprobe/ffmpeg analysis output). No network,
// no uploads: the caller probes a local file and passes the measurements in.

export const PLATFORMS = {
  tiktok: { label: "TikTok", safe: { top: 0.08, bottom: 0.22, left: 0.04, right: 0.14 } },
  reels: { label: "Instagram Reels", safe: { top: 0.10, bottom: 0.24, left: 0.04, right: 0.12 } },
  shorts: { label: "YouTube Shorts", safe: { top: 0.08, bottom: 0.20, left: 0.04, right: 0.12 } },
};

// Every finding carries both the long-standing `ruleId`/`severity` names
// and the `rule`/`level` aliases used in the documented --json schema,
// plus the measured `value` where a rule measured one (omitted otherwise).
const finding = (ruleId, severity, message, fix, value) => ({
  ruleId, rule: ruleId, severity, level: severity, message, fix,
  ...(value !== undefined ? { value } : {}),
});

export function checkClip(probe, platform = "tiktok") {
  const out = [];
  const { width, height, fps, durationSec, loudnessLufs, truePeakDb,
          hasAudio, silence = [], black = [], hook = {} } = probe ?? {};
  if (!width || !height) {
    out.push(finding("dimensions", "error", "Missing video dimensions.", "Probe the file with ffprobe and pass width/height.", { width: width ?? null, height: height ?? null }));
  } else {
    const ratio = width / height;
    if (Math.abs(ratio - 9 / 16) > 0.02)
      out.push(finding("aspect", "warning", `Aspect ${ratio.toFixed(3)} is not 9:16 vertical.`, "Export at 1080x1920 (9:16) for full-screen short-form.", { width, height, ratio: Number(ratio.toFixed(3)) }));
    if (width < 720)
      out.push(finding("resolution", "warning", `Width ${width}px is below 720px.`, "Export at least 720x1280; 1080x1920 preferred.", width));
  }
  if (fps && (fps < 24 || fps > 60))
    out.push(finding("fps", "warning", `Frame rate ${fps} fps is outside 24-60.`, "Export constant 30 or 60 fps.", fps));
  if (durationSec != null && durationSec < 3)
    out.push(finding("duration", "warning", `Clip is only ${durationSec}s.`, "Very short clips rarely hold attention; check the export range.", durationSec));
  if (hasAudio === false)
    out.push(finding("no-audio", "warning", "Clip has no audio track.", "Add voice/music, or confirm the silence is intentional.", false));
  if (loudnessLufs != null && (loudnessLufs < -18 || loudnessLufs > -11))
    out.push(finding("loudness", "warning", `Integrated loudness ${loudnessLufs} LUFS is outside -18..-11.`, "Normalize near -14 LUFS for short-form platforms.", loudnessLufs));
  if (truePeakDb != null && truePeakDb > -1)
    out.push(finding("true-peak", "error", `True peak ${truePeakDb} dBTP can clip after platform encoding.`, "Limit true peak to -1 dBTP or lower.", truePeakDb));
  for (const s of silence)
    if (s.end - s.start >= 1)
      out.push(finding("silence", "warning", `Silence ${s.start}s-${s.end}s (${(s.end - s.start).toFixed(1)}s).`, "Trim or cover long silent gaps.", { start: s.start, end: s.end, durationSec: Number((s.end - s.start).toFixed(3)) }));
  for (const b of black)
    if (b.end - b.start >= 0.5)
      out.push(finding("black-frames", "warning", `Black frames ${b.start}s-${b.end}s.`, "Remove black gaps unless intentional.", { start: b.start, end: b.end, durationSec: Number((b.end - b.start).toFixed(3)) }));
  if (hook.firstFrameBlack)
    out.push(finding("hook", "error", "First frame is black.", "Start on a real frame; the first frame is the thumbnail/hook.", { firstFrameBlack: true }));
  if (hook.silentStartSec >= 1)
    out.push(finding("hook", "warning", `First ${hook.silentStartSec}s are silent.`, "Hook audio should start immediately.", { silentStartSec: hook.silentStartSec }));
  const p = PLATFORMS[platform];
  if (p && hook.textBox) {
    const { x, y, w, h } = hook.textBox; // normalized 0..1
    const s = p.safe;
    if (y < s.top || y + h > 1 - s.bottom || x < s.left || x + w > 1 - s.right)
      out.push(finding("safe-zone", "warning", `Hook text may sit under ${p.label} UI.`, `Keep text within top ${(s.top*100)|0}% / bottom ${(s.bottom*100)|0}% / sides.`, { textBox: hook.textBox }));
  }
  return out;
}

export function summarize(findings) {
  return {
    errors: findings.filter(f => f.severity === "error").length,
    warnings: findings.filter(f => f.severity === "warning").length,
    ok: findings.every(f => f.severity !== "error"),
  };
}

/** Hook score (0-100) with explained signals. Heuristic, not a prediction. */
export function scoreHook(probe, platform = "tiktok") {
  return scoreHookBase(probe, platform, PLATFORMS);
}
