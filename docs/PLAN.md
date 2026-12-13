# clipcheck plan

1. **Core rules (done):** pure checks over probe data + CLI + tests.
2. **Probe runner (done):** spawn local `ffprobe`/`ffmpeg` (user-installed):
   dimensions/fps/duration, `loudnorm` loudness + true peak (`ebur128`
   parser kept as fallback), `silencedetect`, `blackdetect`, first-frame
   black check via `signalstats`. 0-3s frame strip still pending (item 3).
3. **Hook report:** contact sheet of first 3 seconds + safe-zone overlay
   per platform, exported as one PNG/HTML report.
4. **Text detection (optional, local):** OCR hook frames to locate text
   boxes for the safe-zone rule; never upload frames.
5. **Publish:** README with a real sample report, CI, `v0.1.0` after the
   probe runner works end-to-end on real clips.

Non-goals: downloading platform content, bypassing platform limits,
auto-posting. Local files only.
