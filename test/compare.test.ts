import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveCompare } from '../lib/compare.js';

function fixture(overrides: any = {}): any {
  return {
    url: 'https://example.com/',
    extractedAt: 't',
    colors: { palette: [{ normalized: '#133174', count: 40, confidence: 'high' }], semantic: { primary: '#133174' }, cssVariables: {} },
    typography: { styles: [], sources: {} },
    spacing: { scaleType: 'base-8', commonValues: [] },
    borderRadius: { values: [] },
    borders: {}, shadows: [],
    components: { buttons: [], inputs: [], links: [], badges: [] },
    breakpoints: [], iconSystem: [], frameworks: [],
    ...overrides,
  };
}

test('local file path: diffs against the file here', async () => {
  const baseline = fixture();
  const candidate = fixture({ colors: { palette: [{ normalized: '#0a0a0a', count: 40, confidence: 'high' }], semantic: {}, cssVariables: {} } });
  const r = await resolveCompare('baseline.json', candidate, {
    isFile: () => true,
    readFile: () => JSON.stringify(baseline),
  });
  assert.equal(r.mode, 'local');
  assert.equal(r.source, 'baseline.json');
  assert.equal(r.report.status, 'drift');
});

test('local file path: unparseable baseline rejects with a clear error, not a bare SyntaxError', async () => {
  await assert.rejects(
    () => resolveCompare('DESIGN.md', fixture(), {
      isFile: () => true,
      readFile: () => '---\nname: not json\n---',
    }),
    /baseline DESIGN\.md is not a dembrandt JSON extraction .*--save-output/,
  );
});

/**
 * Valid JSON is not an extraction. Without a shape check the baseline reads as
 * empty, every token in the candidate counts as added, and the run reports
 * total drift and exits 1 — a design change that never happened, in the bucket
 * the exit-code contract reserves for real drift.
 */
test('local file path: JSON that is not an extraction rejects rather than scoring as total drift', async () => {
  await assert.rejects(
    () => resolveCompare('baseline.json', fixture(), {
      isFile: () => true,
      readFile: () => JSON.stringify({ nope: true }),
    }),
    /baseline baseline\.json is not a dembrandt JSON extraction \(no "colors" block\)/,
  );
});

test('local file path: an older extraction without today\'s fields still compares', async () => {
  // The check is shallow on purpose. A baseline from an earlier contract is
  // readable and must not be rejected for missing a field added since.
  const old: any = { url: 'https://example.com/', colors: { palette: [], semantic: {} } };
  const r = await resolveCompare('old.json', fixture(), {
    isFile: () => true,
    readFile: () => JSON.stringify(old),
  });
  assert.equal(r.mode, 'local');
});

test('an argument that is not a file is refused, never sent anywhere', async () => {
  for (const arg of ['output/missing.json', 'baselines\\win.json', 'baseline.JSON', 'DESIGN.md', 'abc123']) {
    await assert.rejects(() => resolveCompare(arg, fixture(), { isFile: () => false }), /baseline file not found/);
  }
});
