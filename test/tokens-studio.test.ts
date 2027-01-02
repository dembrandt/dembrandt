import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toDtcgTokens } from '../lib/formatters/dtcg.js';
import type { BrandingResult } from '../lib/types.js';

const script = fileURLToPath(new URL('../../docs/tokens-studio.mjs', import.meta.url));

test('the script from the docs turns the export into one Tokens Studio set of plain values', () => {
  const dtcg = toDtcgTokens({
    url: 'https://example.test',
    colors: { semantic: { primary: 'rgb(26, 115, 232)' }, palette: [{ color: 'rgba(0, 0, 0, 0.5)', count: 9, confidence: 'high' }] },
    typography: { styles: [{ context: 'body', family: 'Inter', size: '1rem', weight: 400, lineHeight: '1.1', count: 5 }, { context: 'h1', family: 'Inter', size: '40px', weight: 510, lineHeight: '1', count: 2 }] },
    spacing: { commonValues: [{ px: '8px', count: 9 }] },
    shadows: [{ shadow: 'rgba(0, 0, 0, 0.2) 0px 2px 4px 0px, inset 0 1px 0 0 #ffffff', confidence: 'high', count: 4 }],
  } as unknown as BrandingResult);
  const dir = mkdtempSync(join(tmpdir(), 'tokens-studio-'));
  writeFileSync(join(dir, 'tokens.json'), JSON.stringify(dtcg));
  const file = JSON.parse(execFileSync(process.execPath, [script, join(dir, 'tokens.json')], { encoding: 'utf8' }));
  rmSync(dir, { recursive: true });

  assert.deepEqual(Object.keys(file), ['dembrandt']);
  const { color, typography, spacing, shadow } = file.dembrandt;
  assert.deepEqual(color.semantic.primary, { $type: 'color', $value: '#1a73e8' });
  assert.equal(color.palette['palette-1'].$value, 'rgba(0, 0, 0, 0.5)');
  assert.equal(spacing['spacing-1'].$value, '8px');
  assert.deepEqual(typography.style['text-body'].$value, { fontFamily: '{typography.font-family.inter}', fontSize: '1rem', fontWeight: 400, lineHeight: '110%', letterSpacing: '0px' });
  assert.equal(typography.style['text-h1'].$value.fontWeight, 500, 'the plugin applies no font at all for a weight it does not know');
  assert.deepEqual(shadow['shadow-1'].$value, [
    { offsetX: '0px', offsetY: '2px', blur: '4px', spread: '0px', color: 'rgba(0, 0, 0, 0.2)' },
    { offsetX: '0px', offsetY: '1px', blur: '0px', spread: '0px', color: '#ffffff', inset: true },
  ]);
});
