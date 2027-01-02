import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  apiKeyError,
  approveWarning,
  colorFormatWarning,
  guardWarnings,
  ignoredDiscoveryWarning,
  loginMultiPageWarning,
  depthWarning,
  domMultiPageWarning,
  readsOnlyStructure,
  loginNeedsTtyError,
  saveStorageStateWarning,
  voiceNeedsOutputFile,
} from '../lib/cli-guards.js';

/**
 * Guards exist so a flag never silently does nothing. Each test pins a flag
 * combination a user can actually type, not the shape of the predicate.
 */

test('--approve is only meaningful against a baseline', () => {
  assert.match(approveWarning({ approve: true }) ?? '', /--approve has no effect/);
  assert.equal(approveWarning({ approve: true, compare: 'base.json' }), null);
  assert.equal(approveWarning({}), null);
});

test('discovery flags are called out whenever explicit paths win', () => {
  assert.match(ignoredDiscoveryWarning({ crawl: 5 }, ['/pricing']) ?? '', /--crawl is ignored/);
  assert.match(ignoredDiscoveryWarning({ sitemap: true }, ['/pricing']) ?? '', /--sitemap is ignored/);
  // --crawl --sitemap together: both lose to the path list, so both are named.
  assert.match(
    ignoredDiscoveryWarning({ crawl: 5, sitemap: true }, ['/pricing']) ?? '',
    /--crawl and --sitemap are ignored/,
  );
});

test('the discovery warning counts the paths it is actually extracting', () => {
  assert.match(ignoredDiscoveryWarning({ crawl: 5 }, ['/a']) ?? '', /the 1 given path\./);
  assert.match(ignoredDiscoveryWarning({ crawl: 5 }, ['/a', '/b']) ?? '', /the 2 given paths\./);
});

test('no discovery warning without both a path list and a discovery flag', () => {
  assert.equal(ignoredDiscoveryWarning({ crawl: 5 }, []), null);
  assert.equal(ignoredDiscoveryWarning({ crawl: 5 }, undefined), null);
  assert.equal(ignoredDiscoveryWarning({}, ['/pricing']), null);
});

test('--color-format warns that the shadcn theme keeps its own notation', () => {
  const warning = colorFormatWarning({ colorFormat: 'rgb', shadcn: true }) ?? '';
  assert.match(warning, /--shadcn/);
  assert.equal(colorFormatWarning({ colorFormat: 'hex', shadcn: true }), null);
});

test('--color-format names only the export paths present in the run', () => {
  assert.equal(colorFormatWarning({ colorFormat: 'oklch' }), null);
  assert.equal(colorFormatWarning({ colorFormat: 'hex', dtcg: true }), null);
  const one = colorFormatWarning({ colorFormat: 'oklch', dtcg: true }) ?? '';
  assert.match(one, /--dtcg is unaffected/);
  assert.doesNotMatch(one, /--html/);
  assert.match(colorFormatWarning({ colorFormat: 'rgb', dtcg: true, html: true }) ?? '', /--dtcg, --html are unaffected/);
});

test('--voice needs a sink of its own because no formatter prints it', () => {
  assert.equal(voiceNeedsOutputFile({ voice: true }, false), true);
  for (const sink of [{ saveOutput: true }, { dtcg: true }, { jsonOnly: true }]) {
    assert.equal(voiceNeedsOutputFile({ voice: true, ...sink }, false), false);
  }
  // An API key means the extraction is synced, so the copy already has a home.
  assert.equal(voiceNeedsOutputFile({ voice: true }, true), false);
  assert.equal(voiceNeedsOutputFile({}, false), false);
});

test('--html and --tailwind do not count as voice sinks: neither renders voice', () => {
  assert.equal(voiceNeedsOutputFile({ voice: true, html: true, tailwind: true }, false), true);
});

test('--save-storage-state is only meaningful with --login', () => {
  assert.match(saveStorageStateWarning({ saveStorageState: 's.json' }) ?? '', /--save-storage-state has no effect/);
  assert.equal(saveStorageStateWarning({ saveStorageState: 's.json', login: true }), null);
  assert.equal(saveStorageStateWarning({}), null);
});

test('--login on a multi-page run warns that only the first page pauses', () => {
  assert.match(loginMultiPageWarning({ login: true, crawl: 3 }, undefined) ?? '', /first page only/);
  assert.match(loginMultiPageWarning({ login: true }, ['/pricing']) ?? '', /--cookie-file/);
  assert.equal(loginMultiPageWarning({ login: true }, undefined), null);
  assert.equal(loginMultiPageWarning({}, ['/pricing']), null);
});

test('guardWarnings emits every applicable warning in emit order', () => {
  const warnings = guardWarnings({ approve: true, crawl: 3, colorFormat: 'oklch', dtcg: true }, ['/pricing']);
  assert.deepEqual(warnings.map((w) => w.slice(2, 11)), ['--approve', '--crawl i', '--color-f']);
  assert.deepEqual(guardWarnings({}, undefined), []);
});

test('--login without a terminal is an error that names the reuse path', () => {
  assert.match(loginNeedsTtyError({ login: true }, false) ?? '', /not a TTY.*--cookie-file/);
  assert.equal(loginNeedsTtyError({ login: true }, true), null);
  assert.equal(loginNeedsTtyError({}, false), null);
});

test('a --key that cannot be sent as a header stops the run and is never echoed', () => {
  const pasted = 'Jos tuloste kertoo\n"Synced to your account"';
  const err = apiKeyError(pasted) ?? '';
  assert.match(err, /--key is not an API key/);
  assert.ok(!err.includes('Synced'), 'the value itself is not printed');
  assert.match(apiKeyError('dmb_abc def') ?? '', /spaces, line breaks/);
  assert.equal(apiKeyError('dmb_MzQ_0123abcdef'), null);
  assert.equal(apiKeyError(undefined), null);
  assert.equal(apiKeyError(''), null);
});

test('--dom warns that only the first page of a crawl, a sitemap or extra paths gets a snapshot', () => {
  assert.match(domMultiPageWarning({ dom: true, sitemap: true, designMd: true }, undefined) ?? '', /first page only/);
  assert.match(domMultiPageWarning({ dom: true, designMd: true }, ['/pricing']) ?? '', /extra paths/);
  assert.equal(domMultiPageWarning({ dom: true }, ['/pricing']), null);
  assert.equal(domMultiPageWarning({ dom: true }, undefined), null);
  assert.equal(domMultiPageWarning({ crawl: 3 }, undefined), null);
});

test('--dom alone reads only the structure, and a flag that needs the design brings the whole run', () => {
  assert.equal(readsOnlyStructure({ dom: true }), true);
  assert.equal(readsOnlyStructure({ dom: true, colorFormat: 'hex', login: true }), true);
  assert.equal(readsOnlyStructure({}), false);
  for (const flag of [{ designMd: true }, { jsonOnly: true }, { tokens: ['t.json'] }, { key: 'dmb_x' }, { html: true }]) {
    assert.equal(readsOnlyStructure({ dom: true, ...flag }), false, JSON.stringify(flag));
  }
});

test('--depth and paths beside --crawl work with --dom alone, and --depth says when it does nothing', () => {
  assert.equal(ignoredDiscoveryWarning({ dom: true, crawl: 5 }, ['/pricing']), null);
  assert.equal(depthWarning({ dom: true, depth: 2 }), null);
  assert.equal(readsOnlyStructure({ dom: true, crawl: 5, sitemap: true }), true);
  assert.match(depthWarning({ dom: true, sitemap: true, depth: 2 }) ?? '', /no effect/);
  assert.match(depthWarning({ depth: 2 }) ?? '', /no effect/);
  assert.match(depthWarning({ dom: true, depth: 2, designMd: true }) ?? '', /no effect/);
});
