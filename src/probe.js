// Real probe runner: spawns the user's local ffprobe/ffmpeg (never uploads
// anything) and turns their output into the probe object checkClip() eats.
//
//   ffprobe            -> dimensions, fps, duration, audio presence
//   ffmpeg blackdetect -> black intervals
//   ffmpeg silencedetect -> silence intervals
//   ffmpeg loudnorm (print_format=json) -> integrated loudness + true peak
//   ffmpeg signalstats on frame 1 -> first-frame black check (mean luma)
//
// The parsers are exported separately so they can be unit-tested against
// captured ffmpeg output without ffmpeg installed.

import { spawn } from "node:child_process";

export const SILENCE_NOISE_DB = -50;   // silencedetect threshold
export const SILENCE_MIN_SEC = 0.5;    // shortest silence interval reported
export const BLACK_MIN_SEC = 0.1;      // shortest black interval reported
export const BLACK_PIXEL_THRESHOLD = 0.10; // blackdetect pix_th
// Mean luma (YAVG, 0-255) at or below this counts as a black first frame.
// Limited-range black sits at 16, full-range at 0; 20 leaves a little room
// for encoder noise without calling a merely dark frame black.
export const FIRST_FRAME_BLACK_YAVG = 20;

const round = (n, places = 3) =>
  n == null || !Number.isFinite(n) ? null : Math.round(n * 10 ** places) / 10 ** places;

function parseRate(rate) {
  if (rate == null) return null;
  if (typeof rate === "number") return rate > 0 ? rate : null;
  const [num, den] = String(rate).split("/").map(Number);
  if (!num) return null;
  return den ? num / den : num;
}

function streamRotation(stream) {
  const side = (stream.side_data_list ?? []).find((s) => s.rotation != null);
  const raw = side?.rotation ?? stream.tags?.rotate;
  const deg = Number(raw);
  return Number.isFinite(deg) ? ((deg % 360) + 360) % 360 : 0;
}

/** Parse `ffprobe -of json -show_streams -show_format` output (object or string). */
export function parseFfprobe(input) {
  const data = typeof input === "string" ? JSON.parse(input) : input;
  const streams = data?.streams ?? [];
  const video = streams.find(
    (s) => s.codec_type === "video" && s.disposition?.attached_pic !== 1 && s.width && s.height,
  );
  const audio = streams.find((s) => s.codec_type === "audio");
  if (!video) return { hasVideo: false, hasAudio: Boolean(audio) };

  const rotation = streamRotation(video);
  const swap = rotation === 90 || rotation === 270;
  const durationSec = round(
    Number(data.format?.duration ?? video.duration ?? audio?.duration) || null,
  );
  return {
    hasVideo: true,
    hasAudio: Boolean(audio),
    videoIndex: video.index ?? 0,
    audioIndex: audio?.index ?? null,
    width: swap ? video.height : video.width,
    height: swap ? video.width : video.height,
    fps: round(parseRate(video.avg_frame_rate) ?? parseRate(video.r_frame_rate)),
    durationSec,
    videoCodec: video.codec_name ?? null,
    pixFmt: video.pix_fmt ?? null,
    colorSpace: video.color_space ?? null,
    colorRange: video.color_range ?? null,
    audioCodec: audio?.codec_name ?? null,
    audioSampleRate: audio?.sample_rate ? Number(audio.sample_rate) : null,
    audioChannels: audio?.channels ?? null,
  };
}

/** Parse the JSON block printed by `loudnorm=print_format=json`. */
export function parseLoudnorm(stderr) {
  const blocks = String(stderr).match(/\{[^{}]*"input_i"[^{}]*\}/g);
  if (!blocks?.length) return { loudnessLufs: null, truePeakDb: null };
  try {
    const j = JSON.parse(blocks[blocks.length - 1]);
    // Silent audio reports "-inf"; surface that as null, not NaN.
    const num = (v) => (Number.isFinite(Number(v)) ? round(Number(v), 2) : null);
    return { loudnessLufs: num(j.input_i), truePeakDb: num(j.input_tp) };
  } catch {
    return { loudnessLufs: null, truePeakDb: null };
  }
}

/** Parse the Summary block of `ebur128=peak=true` (fallback loudness source). */
export function parseEbur128(stderr) {
  const text = String(stderr);
  const summary = text.slice(text.lastIndexOf("Summary:"));
  const i = summary.match(/Integrated loudness:\s*\n\s*I:\s*(-?[\d.]+) LUFS/);
  const peak = summary.match(/True peak:\s*\n\s*Peak:\s*(-?[\d.]+) dBFS/);
  return {
    loudnessLufs: i ? Number(i[1]) : null,
    truePeakDb: peak ? Number(peak[1]) : null,
  };
}

/** Parse `silencedetect` lines into [{start, end}] seconds. */
export function parseSilence(stderr, durationSec = null) {
  const out = [];
  let start = null;
  for (const line of String(stderr).split("\n")) {
    const s = line.match(/silence_start:\s*(-?[\d.]+)/);
    const e = line.match(/silence_end:\s*(-?[\d.]+)/);
    if (s) start = Math.max(0, Number(s[1]));
    if (e && start != null) {
      out.push({ start: round(start), end: round(Number(e[1])) });
      start = null;
    }
  }
  // Silence running to EOF has no silence_end line.
  if (start != null && durationSec != null && durationSec > start)
    out.push({ start: round(start), end: round(durationSec) });
  return out;
}

/** Parse `blackdetect` lines into [{start, end}] seconds. */
export function parseBlack(stderr) {
  const out = [];
  const re = /black_start:(-?[\d.]+)\s+black_end:(-?[\d.]+)/g;
  for (const m of String(stderr).matchAll(re))
    out.push({ start: round(Math.max(0, Number(m[1]))), end: round(Number(m[2])) });
  return out;
}

/** First `lavfi.signalstats.YAVG` value (mean luma of frame 1), or null. */
export function parseFirstFrameYavg(stderr) {
  const m = String(stderr).match(/lavfi\.signalstats\.YAVG=([\d.]+)/);
  return m ? Number(m[1]) : null;
}

/** Hook measurements derived from the raw intervals + first-frame luma. */
export function deriveHook({ silence = [], black = [], firstFrameYavg = null, hasAudio = true, durationSec = null } = {}) {
  const silent = silence.find((s) => s.start <= 0.1);
  return {
    // Signalstats is authoritative (catches a single black frame that
    // blackdetect's minimum duration would miss); fall back to intervals.
    firstFrameBlack: firstFrameYavg != null
      ? firstFrameYavg <= FIRST_FRAME_BLACK_YAVG
      : black.some((b) => b.start <= 0.05),
    silentStartSec: !hasAudio
      ? round(durationSec ?? 0)
      : silent ? round(silent.end) : 0,
  };
}

/** Parse `freezedetect` lines into [{start, end}] seconds. */
export function parseFreeze(stderr, durationSec = null) {
  const out = [];
  let start = null;
  for (const line of String(stderr).split("\n")) {
    const s = line.match(/freeze_start:\s*(-?[\d.]+)/);
    const e = line.match(/freeze_end:\s*(-?[\d.]+)/);
    if (s) start = Math.max(0, Number(s[1]));
    if (e && start != null) {
      out.push({ start: round(start), end: round(Number(e[1])) });
      start = null;
    }
  }
  if (start != null && durationSec != null && durationSec > start)
    out.push({ start: round(start), end: round(durationSec) });
  return out;
}

export class FfmpegMissingError extends Error {
  constructor(binary) {
    super(
      `${binary} not found. clipcheck needs ffmpeg (which provides ffprobe) ` +
      `installed locally — see https://ffmpeg.org/download.html ` +
      `(macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · ` +
      `Windows: winget install Gyan.FFmpeg). ` +
      `Set CLIPCHECK_FFMPEG / CLIPCHECK_FFPROBE if yours lives elsewhere.`,
    );
    this.name = "FfmpegMissingError";
    this.code = "CLIPCHECK_FFMPEG_MISSING";
    this.binary = binary;
  }
}

function run(binary, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    child.on("error", (err) =>
      reject(err.code === "ENOENT" ? new FfmpegMissingError(binary) : err));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

const tail = (text, lines = 5) => text.trim().split("\n").slice(-lines).join("\n");

/**
 * Probe a local media file with ffprobe/ffmpeg.
 * Returns the probe object for checkClip(), plus hasAudio / firstFrameYavg.
 * Options: { ffmpeg, ffprobe } binary paths (default: env override or PATH).
 */
export async function probeFile(file, options = {}) {
  const ffmpeg = options.ffmpeg ?? process.env.CLIPCHECK_FFMPEG ?? "ffmpeg";
  const ffprobe = options.ffprobe ?? process.env.CLIPCHECK_FFPROBE ?? "ffprobe";

  const probeRun = await run(ffprobe, [
    "-v", "error", "-show_streams", "-show_format", "-of", "json", file,
  ]);
  if (probeRun.code !== 0)
    throw new Error(`ffprobe could not read ${file}:\n${tail(probeRun.stderr)}`);
  const meta = parseFfprobe(probeRun.stdout);
  if (!meta.hasVideo) throw new Error(`No video stream found in ${file}.`);

  // One analysis pass: blackdetect on video; silencedetect + loudnorm on
  // audio when present. Output is discarded (-f null -); we read stderr.
  const filters = [`[0:${meta.videoIndex}]blackdetect=d=${BLACK_MIN_SEC}:pix_th=${BLACK_PIXEL_THRESHOLD},freezedetect=n=0.003:d=2[v]`];
  const maps = ["-map", "[v]"];
  if (meta.hasAudio) {
    filters.push(
      `[0:${meta.audioIndex}]silencedetect=noise=${SILENCE_NOISE_DB}dB:d=${SILENCE_MIN_SEC},loudnorm=print_format=json[a]`,
    );
    maps.push("-map", "[a]");
  }
  const analysis = await run(ffmpeg, [
    "-nostats", "-i", file, "-filter_complex", filters.join(";"), ...maps, "-f", "null", "-",
  ]);
  if (analysis.code !== 0)
    throw new Error(`ffmpeg analysis failed for ${file}:\n${tail(analysis.stderr)}`);

  const firstFrame = await run(ffmpeg, [
    "-nostats", "-i", file, "-map", `0:${meta.videoIndex}`, "-frames:v", "1",
    "-vf", "signalstats,metadata=print:key=lavfi.signalstats.YAVG", "-f", "null", "-",
  ]);
  const firstFrameYavg = firstFrame.code === 0 ? parseFirstFrameYavg(firstFrame.stderr) : null;

  const silence = meta.hasAudio ? parseSilence(analysis.stderr, meta.durationSec) : [];
  const black = parseBlack(analysis.stderr);
  const { loudnessLufs, truePeakDb } = meta.hasAudio
    ? parseLoudnorm(analysis.stderr)
    : { loudnessLufs: null, truePeakDb: null };

  return {
    width: meta.width,
    videoCodec: meta.videoCodec, pixFmt: meta.pixFmt,
    colorSpace: meta.colorSpace, colorRange: meta.colorRange,
    audioCodec: meta.audioCodec, audioSampleRate: meta.audioSampleRate,
    audioChannels: meta.audioChannels,
    freeze: parseFreeze(analysis.stderr, meta.durationSec),
    height: meta.height,
    fps: meta.fps,
    durationSec: meta.durationSec,
    hasAudio: meta.hasAudio,
    loudnessLufs,
    truePeakDb,
    silence,
    black,
    firstFrameYavg,
    hook: deriveHook({
      silence, black, firstFrameYavg,
      hasAudio: meta.hasAudio, durationSec: meta.durationSec,
    }),
  };
}
