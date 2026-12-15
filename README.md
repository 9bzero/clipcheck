# clipcheck

[![CI](https://github.com/9bzero/clipcheck/actions/workflows/ci.yml/badge.svg)](https://github.com/9bzero/clipcheck/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/9bzero/clipcheck)](https://github.com/9bzero/clipcheck/releases) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Local pre-publish checks for vertical short-form clips (TikTok / Reels /
Shorts). Everything runs on your machine — no uploads, no accounts, zero
npm dependencies. It probes your file with your own `ffprobe`/`ffmpeg`
and reports problems with a concrete fix for each.

## Requirements

- Node.js ≥ 18
- `ffmpeg` + `ffprobe` on your PATH
  (macOS: `brew install ffmpeg` · Debian/Ubuntu: `sudo apt install ffmpeg` ·
  Windows: `winget install Gyan.FFmpeg`).
  If they live elsewhere, set `CLIPCHECK_FFMPEG` / `CLIPCHECK_FFPROBE`.
  Without ffmpeg you can still use probe-JSON mode (below).

## Usage

```bash
node src/cli.js clip.mp4            # TikTok rules by default
node src/cli.js clip.mp4 reels      # or: tiktok | reels | shorts
node src/cli.js clip.mp4 shorts --json
```

Or install the `clipcheck` command from a clone (not on the npm registry):

```bash
npm install -g .
clipcheck clip.mp4 tiktok
```

Example — a 720×1280 clip that opens with 1s of black + silence and is
too quiet:

```console
$ clipcheck clip.mp4 tiktok
clip.mp4 (TikTok): 720x1280 · 30 fps · 5s · -22.85 LUFS · -18.72 dBTP
WARNING loudness: Integrated loudness -22.85 LUFS is outside -18..-11.
  fix: Normalize near -14 LUFS for short-form platforms.
WARNING silence: Silence 0s-1s (1.0s).
  fix: Trim or cover long silent gaps.
WARNING black-frames: Black frames 0s-1s.
  fix: Remove black gaps unless intentional.
ERROR hook: First frame is black.
  fix: Start on a real frame; the first frame is the thumbnail/hook.
WARNING hook: First 1s are silent.
  fix: Hook audio should start immediately.

1 errors, 4 warnings
```

Exit codes: `0` no errors, `1` errors found, `2` usage error / unreadable
file / ffmpeg missing (with install instructions, no stack trace).

### JSON output (`--json`)

With `--json`, stdout carries exactly one JSON object and nothing else —
no human-readable lines — so scripts and publish pipelines can parse it
directly. Operational errors (usage, unreadable file, missing ffmpeg)
go to stderr with stdout left empty. Exit codes are unchanged.

```json
{
  "file": "clip.mp4",
  "platform": "tiktok",
  "probe": { "width": 1080, "height": 1920, "fps": 30, "durationSec": 42,
             "loudnessLufs": -24, "truePeakDb": 0, "silence": [], "black": [] },
  "findings": [
    { "ruleId": "loudness", "rule": "loudness",
      "severity": "warning", "level": "warning",
      "message": "Integrated loudness -24 LUFS is outside -18..-11.",
      "fix": "Normalize near -14 LUFS for short-form platforms.",
      "value": -24 }
  ],
  "summary": { "errors": 0, "warnings": 1, "ok": true }
}
```

| Field | Meaning |
|---|---|
| `file` | The path as given on the command line |
| `platform` | `tiktok` \| `reels` \| `shorts` |
| `probe` | The measured probe object the rules ran on |
| `findings[]` | One object per problem found (empty when clean) |
| `findings[].level` / `.severity` | `"error"` or `"warning"` (same value; `level` is the documented name) |
| `findings[].rule` / `.ruleId` | Rule id, e.g. `loudness`, `true-peak`, `hook` (same value) |
| `findings[].message` / `.fix` | What is wrong and the concrete fix |
| `findings[].value` | The measured value that tripped the rule, where one exists (number, or an object such as `{ "start": 0, "end": 1, "durationSec": 1 }` for silence/black intervals) |
| `summary` | `{ errors, warnings, ok }` counts; `ok` is true when `errors` is 0 |

### Probe-JSON mode

A `.json` argument is read as pre-measured probe data instead of probing
a media file — handy for pipelines that already measure clips, and the
only way to feed hook-text placement (`hook.textBox`, normalized 0–1)
for the safe-zone check today:

```bash
node src/cli.js probe.json tiktok
```

```json
{ "width": 1080, "height": 1920, "fps": 30, "durationSec": 42,
  "loudnessLufs": -14, "truePeakDb": -1.5, "silence": [], "black": [],
  "hook": { "firstFrameBlack": false, "silentStartSec": 0,
            "textBox": { "x": 0.1, "y": 0.3, "w": 0.7, "h": 0.1 } } }
```

### Library

```js
import { checkClip, summarize, scoreHook } from "./src/index.js"; // pure rules
import { probeFile } from "./src/probe.js";           // ffprobe/ffmpeg runner

const probe = await probeFile("clip.mp4");
const findings = checkClip(probe, "tiktok");
console.log(summarize(findings), findings);
console.log(scoreHook(probe, "tiktok")); // { score, grade, coverage, signals, disclaimer }
```

## What it checks

| Check | Rule | How it's measured |
|---|---|---|
| Aspect | 9:16 vertical | ffprobe dimensions (rotation-aware) |
| Resolution | width ≥ 720px | ffprobe |
| Frame rate | 24–60 fps | ffprobe `avg_frame_rate` |
| Duration | ≥ 3s | ffprobe |
| Loudness | −18…−11 LUFS integrated | ffmpeg `loudnorm` analysis |
| True peak | ≤ −1 dBTP | ffmpeg `loudnorm` analysis |
| Silence | gaps ≥ 1s flagged | `silencedetect` (−50 dB, ≥ 0.5s intervals) |
| Black frames | gaps ≥ 0.5s flagged | `blackdetect` (`pix_th=0.10`, ≥ 0.1s intervals) |
| Hook | first frame not black; audio starts < 1s in | frame-1 mean luma (`signalstats` YAVG ≤ 20 = black) + silence intervals |
| Safe zone | hook text clear of platform UI | `hook.textBox` from probe JSON vs per-platform margins |

### Hook score (heuristic)

`scoreHook(probe, platform)` returns a 0–100 opening-hook score with
every point explained in `signals`, plus `coverage` (how much of the
checklist your probe data could measure). It weighs the first frame,
early silence/black, loudness, safe zone, and — when you supply them —
`hook.transcript`/`hook.caption` opening words (EN+AR curiosity/payoff
word patterns), `hook.firstSpeechSec`, `hook.sceneCutsFirst3Sec` and
`hook.motionScore`. The CLI prints it and `--json` includes it as
`hookScore`.

This is a transparent weighted checklist, **not a model and not a
prediction of views or retention**. Unknown signals are excluded and
the score is renormalised over what was measured, so check `coverage`
before comparing scores.

## Honest limitations

- Safe-zone checking needs a text box you supply via probe JSON; there is
  no OCR/text detection yet (see `docs/PLAN.md`).
- Only the first video and first audio stream are analyzed; cover art
  (attached pictures) is skipped.
- The loudness pass decodes the whole clip (loudnorm resamples to
  192 kHz), so long clips take a few seconds.
- Thresholds are sensible defaults for short-form platforms, not
  guarantees of how any platform will treat your clip.

## Development

```bash
node --test   # zero dependencies; parser tests use captured ffmpeg output
```

## License

MIT

## Related tools

Part of a small local-first toolkit for Arabic AI workflows:

- [arabic-prompt-check](https://github.com/9bzero/arabic-prompt-check) — lint Arabic prompts before they reach a model.
- [ai-output-validator](https://github.com/9bzero/ai-output-validator) — validate structured model output and flag leaks.
- [rag-eval-lite](https://github.com/9bzero/rag-eval-lite) — measure retrieval quality locally.
- [rtl-check](https://github.com/9bzero/rtl-check) — catch Arabic/BiDi and RTL CSS problems.
- [env-check](https://github.com/9bzero/env-check) — validate environment and LLM configuration safely.
