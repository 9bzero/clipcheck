# Changelog

## [0.2.0] - 2026-12-26

### Added
- Caption sidecar checks: `parseCaptions`/`checkCaptions` (SRT/WebVTT
  reading speed, line length, lines, duration, overlaps, past-the-end)
  and CLI `--captions`.
- Encoding rules measured from ffprobe: video/audio codec, pixel
  format, colour space/range tagging, audio sample rate; frozen-picture
  detection via `freezedetect`.
- Browser playground (`docs/index.html`) for probe JSON and captions.
- Published labeled benchmark corpus (`benchmark/`, 20 probe cases);
  README rewrite, FAQ, `docs/COMPARISON.md`.


All notable changes to clipcheck are documented here.
Format follows [Keep a Changelog](https://keepachangelog.com); versions
follow [Semantic Versioning](https://semver.org).

## [Unreleased]

### Added

- Community and package metadata: contribution and security guides, issue and pull-request templates, README badges, related-tool links, and npm-ready repository metadata.

### Added
- Hook scoring heuristics (`src/hook.js`, `scoreHook()`): a transparent
  0–100 weighted checklist over first frame, early silence/black,
  loudness, safe zone and optional supplied signals (opening
  transcript/caption word patterns EN+AR, first-speech time, early
  scene cuts, motion score), with per-signal explanations and a
  coverage ratio. CLI prints it; `--json` adds `hookScore`. Explicitly
  not a model and not a views/retention prediction.
- Documented, structured `--json` output: exactly one JSON object on
  stdout (`file`, `platform`, `probe`, `findings`, `summary`), with each
  finding carrying `level`, `rule`, `message`, `fix`, and the measured
  `value` where a rule measured one (`severity`/`ruleId` kept as
  aliases). Operational errors go to stderr with stdout empty; exit
  codes unchanged. CLI tests spawn the real CLI and assert the JSON
  parses with no human text on stdout.

## [0.1.0] - 2026-12-14

First usable release.

### Added
- Real ffprobe/ffmpeg probe runner (`src/probe.js`): dimensions (rotation-
  aware), fps, duration, integrated loudness + true peak via `loudnorm`
  analysis, silence via `silencedetect`, black frames via `blackdetect`,
  and a first-frame black check via `signalstats` mean luma.
- CLI probes media files directly: `clipcheck clip.mp4 [tiktok|reels|shorts]`,
  with `--json` output and `--help`. Probe-JSON mode kept.
- Graceful error with install instructions when ffmpeg/ffprobe is missing
  (exit 2, no stack trace); `CLIPCHECK_FFMPEG` / `CLIPCHECK_FFPROBE`
  overrides for non-PATH installs.
- `no-audio` warning when a clip has no audio track.
- Parser unit tests against captured ffmpeg output (no ffmpeg needed to
  run the test suite), CLI tests, zero dependencies, `node --test`.

### Existing
- Pure rule engine (`src/index.js`): aspect, resolution, fps, duration,
  loudness, true peak, silence, black frames, hook, safe zones.
