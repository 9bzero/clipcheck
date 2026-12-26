# Benchmark

Published labeled corpus (`cases.json`): 20 synthetic probe cases — one
defect each (aspect, loudness, true peak, silence, black, freeze,
codec, colour, captions-adjacent encoding, hook, safe zone…) plus a
clean control. Each case lists the rule ids that must fire, exactly.

Run it:

```bash
node benchmark/run.mjs
node benchmark/run.mjs --json
```

Current snapshot: precision 1.00, recall 1.00 (tp 19, fp 0, fn 0).

This is regression evidence for the rule engine over probe data, not a
claim about platform behaviour. Real-file measurement is covered
separately by the test suite, which probes a generated clip with real
ffmpeg when available. Probe cases from real exports that clipcheck
judges wrong are the most useful contributions.
