#!/usr/bin/env node
// Usage:
//   clipcheck clip.mp4 [tiktok|reels|shorts] [--json]   probe with ffmpeg
//   clipcheck probe.json [tiktok|reels|shorts] [--json] pre-measured probe
// Exit codes: 0 = no errors, 1 = errors found, 2 = usage / IO / ffmpeg missing.
import { existsSync, readFileSync } from "node:fs";
import { checkClip, summarize, scoreHook, PLATFORMS, parseCaptions, checkCaptions } from "./index.js";
import { probeFile, FfmpegMissingError } from "./probe.js";

const USAGE = `Usage: clipcheck <clip.mp4|probe.json> [tiktok|reels|shorts] [--json] [--captions file.srt|file.vtt]

Probes a local clip with ffprobe/ffmpeg (must be installed) and checks it
for vertical short-form publishing. A .json file is read as a pre-measured
probe object instead. --json prints one JSON object (see README:
{ file, platform, probe, findings, summary, hookScore }) and nothing else on stdout;
operational errors go to stderr.`;

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) { console.log(USAGE); process.exit(0); }
const asJson = args.includes("--json");
let captionsFile = null;
const positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === "--json") continue;
  if (args[i] === "--captions") {
    captionsFile = args[++i];
    if (!captionsFile) { console.error(USAGE); process.exit(2); }
    continue;
  }
  positional.push(args[i]);
}
const [file, platform = "tiktok"] = positional;

if (!file || positional.length > 2 || positional.some((a) => a.startsWith("-")) || !PLATFORMS[platform]) {
  console.error(USAGE);
  process.exit(2);
}
if (!existsSync(file)) {
  console.error(`clipcheck: no such file: ${file}`);
  process.exit(2);
}

let probe;
try {
  probe = file.toLowerCase().endsWith(".json")
    ? JSON.parse(readFileSync(file, "utf8"))
    : await probeFile(file);
} catch (err) {
  console.error(`clipcheck: ${err.message}`);
  if (!(err instanceof FfmpegMissingError) && err instanceof SyntaxError)
    console.error("clipcheck: probe file is not valid JSON.");
  process.exit(2);
}

if (!probe || typeof probe !== "object" || Array.isArray(probe)) {
  console.error("clipcheck: probe data must be a JSON object.");
  process.exit(2);
}

const findings = checkClip(probe, platform);
let captions = null;
if (captionsFile) {
  if (!existsSync(captionsFile)) {
    console.error(`clipcheck: no such file: ${captionsFile}`);
    process.exit(2);
  }
  const cues = parseCaptions(readFileSync(captionsFile, "utf8"));
  if (!cues.length) {
    console.error(`clipcheck: no caption cues found in ${captionsFile} (expected SRT or WebVTT)`);
    process.exit(2);
  }
  const captionFindings = checkCaptions(cues, { durationSec: probe.durationSec ?? undefined });
  captions = { file: captionsFile, cues: cues.length, findings: captionFindings };
  findings.push(...captionFindings);
}
const hookScore = scoreHook(probe, platform);
const summary = summarize(findings);

if (asJson) {
  console.log(JSON.stringify({ file, platform, probe, findings, summary, hookScore, ...(captions ? { captions } : {}) }, null, 2));
} else {
  const bits = [];
  if (probe.width && probe.height) bits.push(`${probe.width}x${probe.height}`);
  if (probe.fps) bits.push(`${probe.fps} fps`);
  if (probe.durationSec != null) bits.push(`${probe.durationSec}s`);
  if (probe.hasAudio === false) bits.push("no audio");
  else if (probe.loudnessLufs != null)
    bits.push(`${probe.loudnessLufs} LUFS`, `${probe.truePeakDb} dBTP`);
  if (bits.length) console.log(`${file} (${PLATFORMS[platform].label}): ${bits.join(" · ")}`);
  for (const f of findings)
    console.log(`${f.severity.toUpperCase()} ${f.ruleId}: ${f.message}\n  fix: ${f.fix}`);
  if (!findings.length) console.log("No problems found.");
  if (hookScore.score !== null)
    console.log(`Hook score (heuristic, not a prediction): ${hookScore.score}/100 (${hookScore.grade}, coverage ${Math.round(hookScore.coverage * 100)}%)`);
  console.log(`\n${summary.errors} errors, ${summary.warnings} warnings`);
}
process.exit(summary.ok ? 0 : 1);
