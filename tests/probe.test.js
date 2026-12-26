import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import {
  parseFfprobe, parseLoudnorm, parseEbur128, parseSilence, parseBlack,
  parseFirstFrameYavg, deriveHook, probeFile, FfmpegMissingError,
} from "../src/probe.js";

const exec = promisify(execFile);
const CLI = new URL("../src/cli.js", import.meta.url).pathname;

// Fixtures trimmed from real ffmpeg 8.x stderr.
const LOUDNORM_STDERR = `
[Parsed_loudnorm_1 @ 0x78f060003e80] 
{
\t"input_i" : "-22.85",
\t"input_tp" : "-18.72",
\t"input_lra" : "0.00",
\t"input_thresh" : "-32.85",
\t"output_i" : "-24.00",
\t"output_tp" : "-17.44",
\t"normalization_type" : "dynamic",
\t"target_offset" : "0.00"
}
[out#0/null @ 0x60213d490480] video:50KiB audio:1506KiB`;

const EBUR128_STDERR = `
[Parsed_ebur128_0 @ 0x71ab60001fc0] t: 3.999977   I: -27.8 LUFS  TPK: -21.3 dBFS
[Parsed_ebur128_0 @ 0x71ab60001fc0] Summary:

  Integrated loudness:
    I:         -27.8 LUFS
    Threshold: -37.8 LUFS

  Loudness range:
    LRA:         0.0 LU

  True peak:
    Peak:      -21.3 dBFS`;

test("parseFfprobe: dimensions, fps, duration, audio", () => {
  const meta = parseFfprobe(JSON.stringify({
    streams: [
      { index: 0, codec_type: "video", width: 720, height: 1280, avg_frame_rate: "30000/1001", r_frame_rate: "30/1" },
      { index: 1, codec_type: "audio", avg_frame_rate: "0/0" },
    ],
    format: { duration: "5.000000" },
  }));
  assert.deepEqual(meta, {
    hasVideo: true, hasAudio: true, videoIndex: 0, audioIndex: 1,
    width: 720, height: 1280, fps: 29.97, durationSec: 5,
    videoCodec: null, pixFmt: null, colorSpace: null, colorRange: null,
    audioCodec: null, audioSampleRate: null, audioChannels: null,
  });
});

test("parseFfprobe: rotation swaps dimensions, cover art is skipped", () => {
  const meta = parseFfprobe({
    streams: [
      { index: 0, codec_type: "video", width: 500, height: 500, disposition: { attached_pic: 1 } },
      { index: 1, codec_type: "video", width: 1920, height: 1080, avg_frame_rate: "30/1",
        side_data_list: [{ side_data_type: "Display Matrix", rotation: -90 }] },
    ],
    format: { duration: "12.5" },
  });
  assert.equal(meta.videoIndex, 1);
  assert.equal(meta.width, 1080);
  assert.equal(meta.height, 1920);
  assert.equal(meta.hasAudio, false);
});

test("parseFfprobe: no video stream", () => {
  assert.deepEqual(parseFfprobe({ streams: [{ codec_type: "audio" }] }),
    { hasVideo: false, hasAudio: true });
});

test("parseLoudnorm: integrated loudness + true peak", () => {
  assert.deepEqual(parseLoudnorm(LOUDNORM_STDERR),
    { loudnessLufs: -22.85, truePeakDb: -18.72 });
});

test("parseLoudnorm: silent audio (-inf) and missing block become null", () => {
  assert.deepEqual(parseLoudnorm('{ "input_i" : "-inf", "input_tp" : "-inf" }'),
    { loudnessLufs: null, truePeakDb: null });
  assert.deepEqual(parseLoudnorm("no loudnorm here"),
    { loudnessLufs: null, truePeakDb: null });
});

test("parseEbur128: summary loudness + true peak", () => {
  assert.deepEqual(parseEbur128(EBUR128_STDERR),
    { loudnessLufs: -27.8, truePeakDb: -21.3 });
});

test("parseSilence: pairs, and silence running to EOF", () => {
  const stderr = `
[Parsed_silencedetect_2 @ 0x723958004400] silence_start: 0
[Parsed_silencedetect_2 @ 0x723958004400] silence_end: 1.000016 | silence_duration: 1.000016
[Parsed_silencedetect_2 @ 0x723958004400] silence_start: 8.5`;
  assert.deepEqual(parseSilence(stderr, 10),
    [{ start: 0, end: 1 }, { start: 8.5, end: 10 }]);
  assert.deepEqual(parseSilence("", 10), []);
});

test("parseBlack: blackdetect intervals", () => {
  const stderr = "[Parsed_blackdetect_0 @ 0x723958003c80] black_start:0 black_end:1 black_duration:1\n" +
    "[Parsed_blackdetect_0 @ 0x723958003c80] black_start:4.2 black_end:5 black_duration:0.8";
  assert.deepEqual(parseBlack(stderr),
    [{ start: 0, end: 1 }, { start: 4.2, end: 5 }]);
});

test("parseFirstFrameYavg + deriveHook", () => {
  const yavg = parseFirstFrameYavg(
    "[Parsed_metadata_1 @ 0x71f9bc002300] lavfi.signalstats.YAVG=16\n" +
    "[Parsed_metadata_1 @ 0x71f9bc002300] lavfi.signalstats.YAVG=126.2");
  assert.equal(yavg, 16); // first frame wins
  assert.deepEqual(
    deriveHook({ silence: [{ start: 0, end: 1 }], black: [{ start: 0, end: 1 }], firstFrameYavg: yavg }),
    { firstFrameBlack: true, silentStartSec: 1 });
  assert.deepEqual(
    deriveHook({ silence: [{ start: 3, end: 4 }], black: [], firstFrameYavg: 126.2 }),
    { firstFrameBlack: false, silentStartSec: 0 });
  // No audio at all: the whole clip is a silent start.
  assert.equal(deriveHook({ hasAudio: false, durationSec: 7 }).silentStartSec, 7);
});

test("probeFile: missing ffprobe raises a friendly error", async () => {
  await assert.rejects(
    probeFile("clip.mp4", { ffprobe: "clipcheck-no-such-ffprobe" }),
    (err) => err instanceof FfmpegMissingError && /ffmpeg.*not found|not found/.test(err.message)
      && /install ffmpeg/.test(err.message),
  );
});

async function runCli(args, env = {}) {
  try {
    const { stdout, stderr } = await exec(process.execPath, [CLI, ...args],
      { env: { ...process.env, ...env } });
    return { code: 0, stdout, stderr };
  } catch (err) {
    return { code: err.code, stdout: err.stdout ?? "", stderr: err.stderr ?? "" };
  }
}

test("CLI: probe.json mode still works", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clipcheck-"));
  const file = join(dir, "probe.json");
  writeFileSync(file, JSON.stringify({
    width: 1080, height: 1920, fps: 30, durationSec: 42,
    loudnessLufs: -14, truePeakDb: 0, silence: [], black: [], hook: {},
  }));
  const { code, stdout } = await runCli([file, "reels"]);
  assert.equal(code, 1); // true-peak error
  assert.match(stdout, /ERROR true-peak/);
  assert.match(stdout, /1 errors, 0 warnings/);
});

test("CLI: missing file and bad platform exit 2", async () => {
  assert.equal((await runCli(["no-such-clip.mp4"])).code, 2);
  const dir = mkdtempSync(join(tmpdir(), "clipcheck-"));
  const file = join(dir, "probe.json");
  writeFileSync(file, "{}");
  const bad = await runCli([file, "myspace"]);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /Usage: clipcheck/);
});

test("CLI: ffmpeg missing is graceful (exit 2, install hint, no stack)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "clipcheck-"));
  const file = join(dir, "clip.mp4");
  writeFileSync(file, "not really a video");
  const { code, stderr } = await runCli([file],
    { CLIPCHECK_FFPROBE: "clipcheck-no-such-ffprobe" });
  assert.equal(code, 2);
  assert.match(stderr, /not found/);
  assert.match(stderr, /install ffmpeg/);
  assert.doesNotMatch(stderr, /at .*\.js:/); // no stack trace
});
