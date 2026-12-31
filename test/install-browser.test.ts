import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const installer = new URL('../lib/install-browser.js', import.meta.url).href;

test('browser install output never reaches stdout, so --json-only stays parseable on a first run', () => {
  const run = spawnSync(process.execPath, ['--input-type=module', '-e',
    `const { installBrowsers } = await import(${JSON.stringify(installer)}); installBrowsers(['no-such-engine']);`,
  ], { encoding: 'utf8', timeout: 60_000 });
  assert.equal(run.stdout, '');
  assert.match(run.stderr, /Installing Playwright no-such-engine/);
});

test('installing a browser keeps the ones another Playwright version put in the shared cache', () => {
  const cache = mkdtempSync(join(tmpdir(), 'browser-cache-'));
  const other = join(cache, 'chromium-1111');
  mkdirSync(other);
  writeFileSync(join(other, 'INSTALLATION_COMPLETE'), '');
  const env: NodeJS.ProcessEnv = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: cache, PLAYWRIGHT_DOWNLOAD_HOST: 'http://127.0.0.1:9' };
  delete env.PLAYWRIGHT_SKIP_BROWSER_GC;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e',
    `const { installBrowsers } = await import(${JSON.stringify(installer)}); installBrowsers(['ffmpeg']);`,
  ], { encoding: 'utf8', timeout: 60_000, env });
  assert.match(run.stderr, /127\.0\.0\.1:9/, 'the installer has to get past its cleanup for this to mean something');
  assert.ok(existsSync(other));
  rmSync(cache, { recursive: true });
});
