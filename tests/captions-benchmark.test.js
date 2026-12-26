import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { checkClip, parseCaptions, checkCaptions } from '../src/index.js';
import { parseFfprobe, parseFreeze, probeFile } from '../src/probe.js';

test('parseCaptions handles SRT and WebVTT, strips tags', () => {
  const srt = '1\n00:00:00,000 --> 00:00:02,000\nHello <b>world</b>\n\n2\n00:00:02,500 --> 00:00:04,000\nSecond line\n';
  const cues = parseCaptions(srt);
  assert.equal(cues.length, 2);
  assert.equal(cues[0].text, 'Hello world');
  assert.equal(cues[1].start, 2.5);
  const vtt = 'WEBVTT\n\n00:00.000 --> 00:02.000\nمرحبا بالعالم\n';
  assert.equal(parseCaptions(vtt)[0].text, 'مرحبا بالعالم');
  assert.deepEqual(parseCaptions('not captions'), []);
});

test('checkCaptions flags speed, length, overlap, past-end', () => {
  const cues = parseCaptions([
    '1\n00:00:00,000 --> 00:00:01,000\n' + 'x'.repeat(50),
    '2\n00:00:00,500 --> 00:00:09,000\nOverlap and late',
  ].join('\n\n'));
  const ids = checkCaptions(cues, { durationSec: 5 }).map(f => f.ruleId);
  assert.ok(ids.includes('caption-line-length'));
  assert.ok(ids.includes('caption-reading-speed'));
  assert.ok(ids.includes('caption-overlap'));
  assert.ok(ids.includes('caption-past-end'));
  const clean = parseCaptions('1\n00:00:00,000 --> 00:00:02,000\nShort and readable\n');
  assert.deepEqual(checkCaptions(clean, { durationSec: 30 }), []);
});

test('encoding rules only fire on measured values', () => {
  const base = { width: 1080, height: 1920, fps: 30, durationSec: 30, loudnessLufs: -14, truePeakDb: -2, hook: {} };
  assert.deepEqual(checkClip(base), []); // unmeasured codec/colour: silent, not guessed
  const ids = checkClip({ ...base, videoCodec: 'mpeg4', pixFmt: 'yuv422p', colorSpace: null,
    colorRange: 'pc', audioCodec: 'pcm_s16le', audioSampleRate: 22050,
    freeze: [{ start: 4, end: 8 }] }).map(f => f.ruleId);
  assert.deepEqual(ids.sort(), ['audio-codec', 'audio-sample-rate', 'color-range',
    'color-space', 'freeze-frames', 'pixel-format', 'video-codec']);
});

test('parseFfprobe surfaces codec/colour/audio; parseFreeze pairs intervals', () => {
  const meta = parseFfprobe({ streams: [
    { codec_type: 'video', codec_name: 'h264', width: 1080, height: 1920, pix_fmt: 'yuv420p',
      color_space: 'bt709', color_range: 'tv', avg_frame_rate: '30/1', index: 0 },
    { codec_type: 'audio', codec_name: 'aac', sample_rate: '48000', channels: 2, index: 1 },
  ], format: { duration: '30' } });
  assert.equal(meta.videoCodec, 'h264'); assert.equal(meta.colorSpace, 'bt709');
  assert.equal(meta.audioSampleRate, 48000);
  assert.deepEqual(parseFreeze('freeze_start: 4.0\nfreeze_end: 8.5\n', 30), [{ start: 4, end: 8.5 }]);
  assert.deepEqual(parseFreeze('freeze_start: 28\n', 30), [{ start: 28, end: 30 }]);
});

test('published benchmark corpus reproduces precision/recall 1.0', () => {
  const { cases } = JSON.parse(readFileSync(new URL('../benchmark/cases.json', import.meta.url), 'utf8'));
  let tp = 0, fp = 0, fn = 0;
  for (const c of cases) {
    const got = [...new Set(checkClip(c.probe, c.platform).map(f => f.ruleId))];
    tp += c.expectedRules.filter(r => got.includes(r)).length;
    fn += c.expectedRules.filter(r => !got.includes(r)).length;
    fp += got.filter(r => !c.expectedRules.includes(r)).length;
  }
  assert.equal(cases.length, 20);
  assert.deepEqual({ tp, fp, fn }, { tp: 19, fp: 0, fn: 0 });
});

test('CLI --captions merges caption findings into JSON', () => {
  const dir = mkdtempSync(join(tmpdir(), 'clip-'));
  const probe = join(dir, 'probe.json'), caps = join(dir, 'caps.srt');
  writeFileSync(probe, JSON.stringify({ width: 1080, height: 1920, fps: 30, durationSec: 10, loudnessLufs: -14, truePeakDb: -2, hook: {} }));
  writeFileSync(caps, '1\n00:00:00,000 --> 00:00:01,000\n' + 'x'.repeat(50) + '\n');
  const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
  const r = spawnSync(process.execPath, [cli, probe, 'tiktok', '--json', '--captions', caps], { encoding: 'utf8' });
  const j = JSON.parse(r.stdout);
  assert.equal(j.captions.cues, 1);
  assert.ok(j.findings.some(f => f.ruleId === 'caption-line-length'));
  assert.equal(spawnSync(process.execPath, [cli, probe, '--captions', join(dir, 'nope.srt')], { encoding: 'utf8' }).status, 2);
});

test('real ffmpeg probe of a generated clip (skipped without ffmpeg)', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'clip-real-'));
  const file = join(dir, 'clip.mp4');
  const gen = spawnSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=30:duration=4',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709',
    '-c:a', 'aac', '-ar', '48000', '-shortest', file], { encoding: 'utf8' });
  if (gen.status !== 0 || !existsSync(file)) { t.skip('ffmpeg unavailable'); return; }
  const probe = await probeFile(file);
  assert.equal(probe.width, 720); assert.equal(probe.height, 1280);
  assert.equal(probe.videoCodec, 'h264'); assert.equal(probe.pixFmt, 'yuv420p');
  assert.equal(probe.audioSampleRate, 48000);
  assert.ok(probe.loudnessLufs != null);
});
