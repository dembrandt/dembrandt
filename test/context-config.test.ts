/**
 * Hardening the untrusted-input surface: malformed CLI cookie/header/screen
 * strings must degrade to safe values, never produce truncated cookies or a NaN
 * viewport. buildContextOptions stays pure (no browser).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseCookies,
  parseHeader,
  parseScreenSize,
  deriveAcceptLanguage,
  buildContextOptions,
  describeContext,
  DEFAULT_SCREEN,
  defaultUserAgent,
} from '../lib/extractors/context-config.js';
import type { ExtractOptions } from '../lib/types.js';

const URL = 'https://example.com/';

test('parseCookies parses a multi-pair string and trims whitespace', () => {
  const out = parseCookies(' a=1 ; b = two ', URL);
  assert.deepEqual(out, [
    { name: 'a', value: '1', url: URL },
    { name: 'b', value: 'two', url: URL },
  ]);
});

test('parseCookies keeps "=" inside the value intact', () => {
  const out = parseCookies('token=ab==cd', URL);
  assert.deepEqual(out, [{ name: 'token', value: 'ab==cd', url: URL }]);
});

test('parseCookies skips pairs with no "=" instead of truncating the name', () => {
  // Previous behavior emitted { name: "bareto", value: "bare" } from indexOf -1.
  assert.deepEqual(parseCookies('bare', URL), []);
  assert.deepEqual(parseCookies('good=1; bare; =orphan', URL), [
    { name: 'good', value: '1', url: URL },
  ]);
});

test('parseCookies returns [] for empty or undefined input', () => {
  assert.deepEqual(parseCookies(undefined, URL), []);
  assert.deepEqual(parseCookies('', URL), []);
  assert.deepEqual(parseCookies('  ;  ', URL), []);
});

test('parseHeader parses a single Name: value pair', () => {
  assert.deepEqual(parseHeader('X-Token: abc123'), { 'X-Token': 'abc123' });
});

test('parseHeader keeps colons inside the value', () => {
  assert.deepEqual(parseHeader('X-Time: 12:30:00'), { 'X-Time': '12:30:00' });
});

test('parseHeader ignores input with no colon or empty name', () => {
  assert.deepEqual(parseHeader('garbage'), {});
  assert.deepEqual(parseHeader(': value'), {});
  assert.deepEqual(parseHeader(undefined), {});
});

test('parseScreenSize parses WIDTHxHEIGHT', () => {
  assert.deepEqual(parseScreenSize('1280x720'), { width: 1280, height: 720 });
});

test('parseScreenSize falls back to default for malformed input', () => {
  assert.deepEqual(parseScreenSize(undefined), DEFAULT_SCREEN);
  assert.deepEqual(parseScreenSize('1280'), DEFAULT_SCREEN);
  assert.deepEqual(parseScreenSize('axb'), DEFAULT_SCREEN);
  assert.deepEqual(parseScreenSize('1280x'), DEFAULT_SCREEN);
  assert.deepEqual(parseScreenSize('-1x720'), DEFAULT_SCREEN);
  assert.deepEqual(parseScreenSize('0x0'), DEFAULT_SCREEN);
});

test('parseScreenSize never yields a NaN dimension', () => {
  const { width, height } = parseScreenSize('NaNxNaN');
  assert.ok(Number.isFinite(width) && Number.isFinite(height));
  assert.deepEqual({ width, height }, { width: DEFAULT_SCREEN.width, height: DEFAULT_SCREEN.height });
});

test('parseScreenSize rounds fractional dimensions to integers', () => {
  assert.deepEqual(parseScreenSize('1280.7x719.4'), { width: 1281, height: 719 });
});

test('parseScreenSize returns a fresh object; mutating it cannot poison the default', () => {
  const a = parseScreenSize('not-a-size') as { width: number; height: number };
  a.width = 1;
  const b = parseScreenSize('also-bad');
  assert.equal(b.width, 1920);
  assert.equal(DEFAULT_SCREEN.width, 1920);
});

test('DEFAULT_SCREEN is frozen against accidental mutation', () => {
  assert.throws(() => {
    (DEFAULT_SCREEN as { width: number }).width = 1;
  }, TypeError);
});

test('deriveAcceptLanguage prefers explicit value, else builds from locale', () => {
  assert.equal(deriveAcceptLanguage('fi-FI', 'da-DK'), 'da-DK');
  assert.equal(deriveAcceptLanguage('fi-FI'), 'fi-FI,fi;q=0.9,en;q=0.8');
});

test('buildContextOptions assembles defaults and is pure', () => {
  const opts = buildContextOptions({});
  assert.deepEqual(opts.viewport, DEFAULT_SCREEN);
  assert.equal(opts.userAgent, defaultUserAgent());
  assert.equal(opts.locale, 'en-US');
  assert.equal(opts.colorScheme, 'light');
  assert.equal(opts.reducedMotion, 'no-preference');
  assert.equal(opts.extraHTTPHeaders['Accept-Language'], 'en-US,en;q=0.9,en;q=0.8');
});

test('a run gives its name and the real browser version, unless it is told to hide', () => {
  const agent = (options: object) => buildContextOptions(options, [], '156.0.8078.4').userAgent;
  assert.match(agent({ _version: '1.2.3' }), / Chrome\/156\.0\.0\.0 Safari\/537\.36 Dembrandt\/1\.2\.3 \(\+https:\/\/www\.dembrandt\.com\/bot\)$/);
  assert.match(agent({ stealth: true }), /Chrome\/156\.0\.0\.0 Safari\/537\.36$/);
  assert.equal(agent({ userAgent: 'mine' }), 'mine');
});

test('buildContextOptions grants the page no permissions', () => {
  assert.ok(!('permissions' in buildContextOptions({})));
});

test('buildContextOptions never puts a custom header on the whole context', () => {
  const opts = buildContextOptions({ header: 'X-Token: abc', screenSize: '800x600' });
  assert.deepEqual(opts.viewport, { width: 800, height: 600 });
  assert.equal(opts.extraHTTPHeaders['X-Token'], undefined);
  assert.ok(opts.extraHTTPHeaders['Accept-Language']);
});

test('buildContextOptions does not mutate its input options', () => {
  const input: ExtractOptions = { header: 'X-A: 1', screenSize: '640x480', locale: 'fi-FI' };
  const snapshot = JSON.stringify(input);
  buildContextOptions(input);
  assert.equal(JSON.stringify(input), snapshot);
});

test('buildContextOptions keeps viewport and screen as separate objects', () => {
  // Aliasing both to one object would let Playwright mutating one corrupt the other.
  const opts = buildContextOptions({ screenSize: '800x600' });
  assert.notEqual(opts.viewport, opts.screen);
  assert.deepEqual(opts.viewport, opts.screen);
});

test('buildContextOptions is deterministic for identical input', () => {
  const opts: ExtractOptions = { locale: 'de-DE', screenSize: '1024x768', header: 'X-Z: y' };
  assert.deepEqual(buildContextOptions(opts), buildContextOptions(opts));
});

test('buildContextOptions forwards httpCredentials and storageState when set', () => {
  const storageState = { cookies: [], origins: [] };
  const opts = buildContextOptions({
    httpCredentials: { username: 'u', password: 'p' },
    storageState,
  }, ['https://example.com']);
  assert.deepEqual(opts.httpCredentials, [{ username: 'u', password: 'p', origin: 'https://example.com' }]);
  assert.equal(opts.storageState, storageState);
});

test('buildContextOptions omits httpCredentials and storageState when unset', () => {
  const opts = buildContextOptions({});
  assert.ok(!('httpCredentials' in opts));
  assert.ok(!('storageState' in opts));
});

test('parseHeader takes a repeated flag and keeps the last value of a repeated name', () => {
  assert.deepEqual(parseHeader(['Authorization: Bearer x', 'X-Flag: new-nav', 'X-Flag: old-nav']), {
    Authorization: 'Bearer x',
    'X-Flag': 'old-nav',
  });
  assert.deepEqual(parseHeader(['no colon', ': empty']), {});
  assert.deepEqual(parseHeader([]), {});
});

test('parseHeader reads every header of a repeated flag', () => {
  assert.deepEqual(parseHeader(['X-A: 1', 'X-B: 2']), { 'X-A': '1', 'X-B': '2' });
});

test('describeContext echoes the dials a default run is measured under', () => {
  const described = describeContext(buildContextOptions({}));
  assert.deepEqual(described, {
    viewport: { width: DEFAULT_SCREEN.width, height: DEFAULT_SCREEN.height },
    deviceScaleFactor: 1,
    isMobile: false,
    hasTouch: false,
    colorScheme: 'light',
    reducedMotion: 'no-preference',
    forcedColors: 'none',
    locale: 'en-US',
    timezoneId: 'America/New_York',
    userAgent: defaultUserAgent(),
  });
});

test('describeContext carries the locale, timezone and viewport the caller set', () => {
  const described = describeContext(buildContextOptions({ locale: 'fi-FI', timezoneId: 'Europe/Helsinki', screenSize: '390x844' }));
  assert.equal(described.locale, 'fi-FI');
  assert.equal(described.timezoneId, 'Europe/Helsinki');
  assert.deepEqual(described.viewport, { width: 390, height: 844 });
  assert.notEqual(described.viewport, buildContextOptions({ screenSize: '390x844' }).viewport);
});
