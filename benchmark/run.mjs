#!/usr/bin/env node
// Benchmark over the published labeled probe corpus in cases.json.
import { readFileSync } from 'node:fs';
import { checkClip } from '../src/index.js';
const { cases } = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
let tp = 0, fp = 0, fn = 0; const rows = [];
for (const c of cases) {
  const got = [...new Set(checkClip(c.probe, c.platform).map(f => f.ruleId))];
  tp += c.expectedRules.filter(r => got.includes(r)).length;
  fn += c.expectedRules.filter(r => !got.includes(r)).length;
  fp += got.filter(r => !c.expectedRules.includes(r)).length;
  rows.push({ id: c.id, expected: c.expectedRules, got });
}
const precision = tp + fp ? +(tp / (tp + fp)).toFixed(4) : 1;
const recall = tp + fn ? +(tp / (tp + fn)).toFixed(4) : 1;
if (process.argv.includes('--json')) console.log(JSON.stringify({ cases: cases.length, tp, fp, fn, precision, recall, rows }, null, 2));
else {
  console.log(`${cases.length} labeled probe cases: precision ${precision}, recall ${recall} (tp ${tp}, fp ${fp}, fn ${fn})`);
  for (const r of rows) if (JSON.stringify(r.expected) !== JSON.stringify(r.got))
    console.log(`  ${r.id}: expected [${r.expected}] got [${r.got}]`);
}
