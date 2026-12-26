// Caption sidecar checks (SRT / WebVTT): reading speed, line length,
// cue duration and overlaps. Pure text in, findings out — same finding
// shape as checkClip. Thresholds are the common broadcast defaults
// (<=42 chars/line, <=2 lines, <=20 chars/sec) and are configurable.

const finding = (ruleId, severity, message, fix, value) => ({
  ruleId, rule: ruleId, severity, level: severity, message, fix,
  ...(value !== undefined ? { value } : {}),
});

function parseTime(s) {
  const m = String(s).trim().match(/(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/);
  if (!m) return null;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) +
    Number(m[4].padEnd(3, '0')) / 1000;
}

/** Parse SRT or WebVTT text into cues: [{index,start,end,lines,text}]. */
export function parseCaptions(text) {
  const src = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const cues = [];
  for (const block of src.split(/\n{2,}/)) {
    const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
    const timingAt = lines.findIndex(l => l.includes('-->'));
    if (timingAt < 0) continue; // WEBVTT header, NOTE, cue numbers, styles
    const [a, b] = lines[timingAt].split('-->');
    const start = parseTime(a), end = parseTime(b);
    if (start == null || end == null) continue;
    const textLines = lines.slice(timingAt + 1)
      .map(l => l.replace(/<[^>]+>/g, '').trim()).filter(Boolean);
    cues.push({
      index: cues.length + 1, start, end, lines: textLines,
      text: textLines.join(' '),
    });
  }
  return cues;
}

/**
 * Check caption cues. Options: { maxCharsPerLine=42, maxLines=2,
 * maxCps=20, minDurationSec=0.8, durationSec } — durationSec (clip
 * length) enables the past-the-end check when known.
 */
export function checkCaptions(cues, options = {}) {
  const maxChars = options.maxCharsPerLine ?? 42;
  const maxLines = options.maxLines ?? 2;
  const maxCps = options.maxCps ?? 20;
  const minDur = options.minDurationSec ?? 0.8;
  const out = [];
  let prevEnd = null;
  for (const cue of cues ?? []) {
    const dur = cue.end - cue.start;
    const at = `Caption ${cue.index} (${cue.start.toFixed(1)}s)`;
    if (dur <= 0)
      out.push(finding('caption-timing', 'error', `${at} ends before it starts.`,
        'Fix the cue timestamps.', { index: cue.index, start: cue.start, end: cue.end }));
    else if (dur < minDur)
      out.push(finding('caption-duration', 'warning', `${at} shows for only ${dur.toFixed(2)}s.`,
        `Keep captions up at least ${minDur}s.`, { index: cue.index, durationSec: +dur.toFixed(3) }));
    if (prevEnd != null && cue.start < prevEnd)
      out.push(finding('caption-overlap', 'warning', `${at} overlaps the previous caption.`,
        'Start it after the previous caption ends.', { index: cue.index, start: cue.start, prevEnd }));
    prevEnd = Math.max(prevEnd ?? 0, cue.end);
    if (cue.lines.length > maxLines)
      out.push(finding('caption-lines', 'warning', `${at} has ${cue.lines.length} lines.`,
        `Split into cues of at most ${maxLines} lines.`, { index: cue.index, lines: cue.lines.length }));
    for (const line of cue.lines)
      if ([...line].length > maxChars)
        out.push(finding('caption-line-length', 'warning',
          `${at} line is ${[...line].length} chars: "${line.slice(0, 30)}…"`,
          `Keep lines at ${maxChars} chars or fewer.`, { index: cue.index, chars: [...line].length }));
    if (dur > 0) {
      const cps = [...cue.text].length / dur;
      if (cps > maxCps)
        out.push(finding('caption-reading-speed', 'warning',
          `${at} reads at ${cps.toFixed(1)} chars/sec.`,
          `Slow it to ${maxCps} chars/sec or split the cue.`,
          { index: cue.index, cps: +cps.toFixed(1) }));
    }
    if (options.durationSec != null && cue.end > options.durationSec + 0.05)
      out.push(finding('caption-past-end', 'warning',
        `${at} ends at ${cue.end.toFixed(1)}s, after the ${options.durationSec}s clip.`,
        'Trim or retime captions to the final cut.',
        { index: cue.index, end: cue.end, durationSec: options.durationSec }));
  }
  return out;
}
