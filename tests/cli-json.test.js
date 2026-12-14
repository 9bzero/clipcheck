import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const CLI = fileURLToPath(new URL("../src/cli.js", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "clipcheck-test-"));

const good = {
  width: 1080, height: 1920, fps: 30, durationSec: 42,
  loudnessLufs: -14, truePeakDb: -1.5, silence: [], black: [],
  hook: { firstFrameBlack: false, silentStartSec: 0 },
};

function probeFile(name, probe) {
  const path = join(dir, name);
  writeFileSync(path, typeof probe === "string" ? probe : JSON.stringify(probe));
  return path;
}

function run(...args) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: "utf8" });
}

test("--json prints exactly one parseable JSON object, nothing else", () => {
  const file = probeFile("good.json", good);
  const r = run(file, "tiktok", "--json");
  assert.equal(r.status, 0);
  assert.equal(r.stderr, "");
  assert.ok(r.stdout.trimStart().startsWith("{"));
  const out = JSON.parse(r.stdout); // throws if any human text leaked in
  assert.equal(out.file, file);
  assert.equal(out.platform, "tiktok");
  assert.deepEqual(out.probe, good);
  assert.deepEqual(out.findings, []);
  assert.deepEqual(out.summary, { errors: 0, warnings: 0, ok: true });
});

test("--json findings carry level, rule, message and measured value", () => {
  const file = probeFile("bad.json", {
    ...good, loudnessLufs: -24, truePeakDb: 0,
    hook: { firstFrameBlack: true, silentStartSec: 0 },
  });
  const r = run(file, "reels", "--json");
  assert.equal(r.status, 1); // errors found — exit code unchanged
  assert.equal(r.stderr, "");
  const out = JSON.parse(r.stdout);
  assert.equal(out.platform, "reels");
  assert.equal(out.summary.errors, 2);
  assert.equal(out.summary.warnings, 1);
  assert.equal(out.summary.ok, false);
  for (const f of out.findings) {
    assert.equal(typeof f.level, "string");
    assert.equal(f.level, f.severity);
    assert.equal(typeof f.rule, "string");
    assert.equal(f.rule, f.ruleId);
    assert.equal(typeof f.message, "string");
    assert.ok("value" in f, `${f.rule} should carry its measured value`);
  }
  const loudness = out.findings.find((f) => f.rule === "loudness");
  assert.equal(loudness.level, "warning");
  assert.equal(loudness.value, -24);
  const peak = out.findings.find((f) => f.rule === "true-peak");
  assert.equal(peak.level, "error");
  assert.equal(peak.value, 0);
});

test("--json operational errors go to stderr, stdout stays empty", () => {
  const missing = run(join(dir, "nope.mp4"), "--json");
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, "");
  assert.match(missing.stderr, /no such file/);

  const invalid = run(probeFile("invalid.json", "{not json"), "--json");
  assert.equal(invalid.status, 2);
  assert.equal(invalid.stdout, "");
  assert.match(invalid.stderr, /not valid JSON/);

  const usage = run(probeFile("good2.json", good), "myspace", "--json");
  assert.equal(usage.status, 2);
  assert.equal(usage.stdout, "");
  assert.match(usage.stderr, /Usage:/);
});

test("human mode is unchanged when --json is absent", () => {
  const file = probeFile("quiet.json", { ...good, loudnessLufs: -24 });
  const r = run(file, "tiktok");
  assert.equal(r.status, 0); // warning only
  assert.match(r.stdout, /WARNING loudness:/);
  assert.match(r.stdout, /0 errors, 1 warnings/);
  assert.throws(() => JSON.parse(r.stdout));
});
