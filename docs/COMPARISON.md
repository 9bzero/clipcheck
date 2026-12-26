# How clipcheck compares

Based on each project's own documentation as of December 2026. Scope
comparison, not a benchmark of the other tools.

| | clipcheck | shortform-qc | video-qc-mcp | vdi |
| --- | --- | --- | --- | --- |
| Shape | Zero-dependency Node CLI + library | npm CLI/library | MCP server + CLI | Python CLI + MCP |
| Measures real file (ffmpeg) | Yes | Yes | Yes | Yes (+ OCR/whisper) |
| Loudness / true peak | Measure | Measure | Measure + two-pass mastering | Measure |
| Silence / black / freeze | Yes / yes / yes | Freeze + duplicates | Dead air + black | Yes, plus dropouts/level steps |
| Codec / colour / pixel format | Yes | Yes | Partial | Yes |
| Caption sidecar checks | SRT/VTT speed/length/overlap | SRT checks | No | OCR + script checks |
| Safe zones | Text-box vs platform margins | Yes | Renders proof overlay PNG | OCR-based |
| Hook score | Explained heuristic + coverage | No | No | Manifest-based release gate |
| Fixes the file for you | No (reports + fix text) | No | Loudness mastering | No |
| MCP / agent interface | No | No | Yes | Yes |

**Where the others are stronger:** video-qc-mcp masters loudness and
renders visual safe-zone proofs; vdi goes much deeper (OCR text
placement, speech-vs-script, release manifests); shortform-qc adds
licence checks and subtitle rules in a published npm package.

**Where this is the right tool:** a small, readable, zero-dependency
gate you can drop into a publish pipeline — measured probe, caption
checks, explained hook score, one JSON verdict — with an Arabic-aware
hook word list and a browser playground for probe data.
