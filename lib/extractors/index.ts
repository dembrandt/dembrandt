import chalk from 'chalk';
import { randomUUID } from 'node:crypto';
import { color } from '../formatters/theme.js';
import { discoverLinks } from '../discovery.js';
import { extractLogo, extractSiteName } from './logo.js';
import { extractColors } from './colors.js';
import { MENU_TRIGGER_SELECTOR, CAROUSEL_NEXT_SELECTOR } from './menu-triggers.js';
import { extractTypography } from './typography.js';
import { extractSpacing, extractBorderRadius, extractBorders, extractShadows } from './spacing.js';
import { extractButtonStyles, extractInputStyles, extractLinkStyles, extractBadgeStyles } from './components.js';
import { detectFrameworks, detectIconSystem, watchTechSources } from '../tech/index.js';
import { measureComponentStates } from './component-states.js';
import { findControls, pointerAway, sampleInteractive, saveScroll, transitionsSettled, uncover } from './interactive-sample.js';
import { extractBreakpoints, extractGradients, extractMotion, extractMotionStatic, FREEZE_STYLE_ID } from './breakpoints.js';
import { extractTeach } from './teach.js';
import { readDom } from '../dom/read.js';
import { toDomYaml } from '../dom/snapshot.js';
import { attachDom } from '../dom/sidecar.js';
import { extractWcagPairs, bindContrastToPalette } from './colors.js';
import { SCHEMA_VERSION } from '../version.js';
import { hslChroma } from '../colors.js';
import { followPrimary, settlePrimary } from './primary.js';

const onPage = <T>(buttons: T[]): T[] => buttons.filter((button) => (button as { source?: string }).source !== 'frame');
import { buildContextOptions, describeContext, parseCookies, parseHeader, parseScreenSize, DEFAULT_LOCALE } from './context-config.js';
import {
  loadAuthSession,
  mergeSessionCookies,
  parseBasicAuth,
  waitForEnter,
  emptyAuthSession,
  isOffTarget,
  expiredSessionWarning,
  sessionRedirectWarning,
  readSessionStorage,
  serializeStorageState,
  writeSessionFile,
  sessionStorageInitScript,
  type AuthSession,
} from './auth-session.js';
import { guardExtractor } from './guard.js';
import { throwIfBlocked } from './block-page.js';
import { dismissConsent, removeConsent } from './consent.js';
import { extractCards, extractNavigation } from './surfaces.js';
import { extractSections } from './sections.js';
import { extractControls } from './controls.js';
import { blockFormSubmits, watchForms } from './submit-guard.js';
import { switchToDark } from './color-scheme.js';
import { stayOnPage } from './stay-on-page.js';
import type { Browser, Page } from 'playwright';
import type { ExtractOptions, BrandingResult, Spinner, ExtractorError, WcagPair } from '../types.js';
import type { VoiceResult } from '../voice/index.js';
import { setFailedNavigation, trackNavigation } from './failed-navigation.js';
import { authOrigins, authScopeWarning, credentialUrlFor, scopeHeaders } from './auth-scope.js';
import { pageIsLocal } from '../public-fetch.js';
import { isFinished, waitForQuiet, waitForSettled, watchRequests, type ReadinessPhase } from '../readiness.js';
import { count } from '../plural.js';

// Gaussian noise via Box-Muller
function gaussian(mean = 0, std = 1) {
  let u, v;
  do { u = Math.random(); } while (u === 0);
  do { v = Math.random(); } while (v === 0);
  return mean + std * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Cubic Bézier interpolation
function bezier(t: number, p0: number, p1: number, p2: number, p3: number): number {
  const mt = 1 - t;
  return mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3;
}

// Physiological tremor: ~8-12Hz oscillation, amplitude varies with fatigue
function tremor(t: number, freq: number, amp: number): number {
  return amp * Math.sin(2 * Math.PI * freq * t) + gaussian(0, amp * 0.3);
}

// Velocity profile: ballistic phase + corrective phase (two-phase Fitts model)
// Humans move fast toward target then make fine corrections — not smooth decel
function velocityProfile(t: number, overshootProb = 0.3): number {
  const hasOvershoot = Math.random() < overshootProb;
  if (t < 0.05) return t / 0.05 * 0.2; // startup latency
  if (t < 0.55) return 0.2 + (t - 0.05) / 0.5; // ballistic acceleration
  if (t < 0.72) return 1.0 - (t - 0.55) / 0.17 * 0.5; // deceleration
  if (hasOvershoot && t < 0.88) return 0.5 + Math.sin((t - 0.72) / 0.16 * Math.PI) * 0.3; // overshoot
  return 0.15 + Math.random() * 0.1; // corrective micro-movements
}

// Sleep helper
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function simulateHumanMouse(page: Page) {
  const vw = 1920, vh = 1080;

  // Per-session behavioral fingerprint — each "user" has consistent quirks
  const profile = {
    handedness: Math.random() < 0.88 ? 'right' : 'left', // right-handed bias
    tremFreq: 8 + Math.random() * 4,        // physiological tremor 8-12Hz
    tremAmp: 0.2 + Math.random() * 0.6,     // tremor amplitude (fatigue)
    driftBias: { x: gaussian(0, 0.15), y: gaussian(0, 0.08) }, // consistent directional drift
    speedMult: 0.7 + Math.random() * 0.8,   // this person moves fast or slow
    overshootTendency: Math.random(),        // how often they overshoot targets
    attentionSpan: 0.4 + Math.random() * 0.6, // affects dwell times
    fatigueRate: Math.random() * 0.3,        // movements degrade over session
  };

  // Plausible entry: cursor was somewhere from before page load, not 0,0
  // Right-handed users tend to park right-center; left-handed left-center
  const entryX = profile.handedness === 'right'
    ? vw * 0.5 + Math.random() * vw * 0.4
    : vw * 0.1 + Math.random() * vw * 0.4;
  const entryY = vh * 0.15 + Math.random() * vh * 0.5;

  let cx = entryX, cy = entryY;
  await page.mouse.move(cx, cy);

  // Weighted zones: humans spend time in predictable areas of a webpage
  const targetZones = [
    { x: [60, 500], y: [15, 75], weight: 3 },    // navigation — high attention
    { x: [150, 1200], y: [80, 380], weight: 4 },  // hero/above-fold — high attention
    { x: [100, 900], y: [350, 720], weight: 3 },  // body content
    { x: [600, 1800], y: [15, 75], weight: 1 },   // right nav / utility links
    { x: [20, 200], y: [200, 900], weight: 1 },   // left sidebar / margin
    { x: [800, 1400], y: [300, 700], weight: 2 }, // mid-right content
  ];
  const totalWeight = targetZones.reduce((s, z) => s + z.weight, 0);

  function pickZone() {
    let r = Math.random() * totalWeight;
    for (const z of targetZones) { r -= z.weight; if (r <= 0) return z; }
    return targetZones[0];
  }

  const sequences = 3 + Math.floor(Math.random() * 5); // 3-7 movements
  let sessionTime = 0;

  for (let s = 0; s < sequences; s++) {
    const fatigue = 1 + profile.fatigueRate * (s / sequences); // movements get sloppier

    // Occasionally abandon a movement mid-way and redirect (changed mind)
    const willAbort = Math.random() < 0.12;

    const zone = pickZone();
    let tx = zone.x[0] + Math.random() * (zone.x[1] - zone.x[0]);
    let ty = zone.y[0] + Math.random() * (zone.y[1] - zone.y[0]);

    // Aborted movement: pick intermediate abort point
    const abortT = willAbort ? 0.25 + Math.random() * 0.45 : 1.0;
    if (willAbort) {
      // Abort destination is partway toward original target, then we'll redirect
      tx = cx + (tx - cx) * abortT;
      ty = cy + (ty - cy) * abortT;
    }

    const dist = Math.hypot(tx - cx, ty - cy);
    if (dist < 5) continue; // skip negligible movements

    // Two-segment path for longer distances (humans curve around obstacles mentally)
    const useWaypoint = dist > 300 && Math.random() < 0.4;
    const movements = useWaypoint ? [
      // Waypoint slightly off the direct line
      {
        tx: cx + (tx - cx) * (0.3 + Math.random() * 0.25) + gaussian(0, 60),
        ty: cy + (ty - cy) * (0.3 + Math.random() * 0.25) + gaussian(0, 80),
      },
      { tx, ty },
    ] : [{ tx, ty }];

    for (const { tx: etx, ty: ety } of movements) {
      const segDist = Math.hypot(etx - cx, ety - cy);

      // Bézier control points — asymmetric, biased by hand dominance
      const lateralBias = profile.handedness === 'right' ? 1 : -1;
      const cp1x = cx + (etx - cx) * (0.15 + Math.random() * 0.25) + gaussian(0, 35) * fatigue;
      const cp1y = cy + (ety - cy) * (0.05 + Math.random() * 0.2) + gaussian(0, 50) * fatigue + lateralBias * gaussian(0, 15);
      const cp2x = cx + (etx - cx) * (0.65 + Math.random() * 0.25) + gaussian(0, 25) * fatigue;
      const cp2y = cy + (ety - cy) * (0.75 + Math.random() * 0.2) + gaussian(0, 35) * fatigue + lateralBias * gaussian(0, 10);

      // Fitts's law: duration ~ a + b*log2(2D/W), simplified to distance-based
      const targetWidth = 20 + Math.random() * 80; // perceived click target size
      const fittsDuration = (300 + 200 * Math.log2(2 * segDist / targetWidth)) * profile.speedMult * fatigue;
      const steps = Math.max(30, Math.floor(segDist * 0.18 * profile.speedMult));

      let stepTime = 0;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const speed = velocityProfile(t, profile.overshootTendency);
        const stepMs = (fittsDuration / steps) / Math.max(speed, 0.05);

        const mx = bezier(t, cx, cp1x, cp2x, etx);
        const my = bezier(t, cy, cp1y, cp2y, ety);

        // Layered noise: micro-tremor + physiological oscillation + drift bias
        const tSec = (sessionTime + stepTime) / 1000;
        const tx_noise = tremor(tSec, profile.tremFreq, profile.tremAmp * fatigue)
          + profile.driftBias.x * (1 - speed); // drift more when slow
        const ty_noise = tremor(tSec + 0.37, profile.tremFreq * 0.93, profile.tremAmp * 0.7 * fatigue)
          + profile.driftBias.y * (1 - speed);

        await page.mouse.move(mx + tx_noise, my + ty_noise);
        stepTime += stepMs;

        // Attention catch: sudden freeze when "something interesting" is spotted
        if (Math.random() < 0.03) {
          const freezeMs = 80 + Math.random() * 300;
          // During freeze: very slow drift, not absolute stillness
          const freezeSteps = Math.ceil(freezeMs / 16);
          for (let f = 0; f < freezeSteps; f++) {
            await page.mouse.move(
              mx + tx_noise + gaussian(0, 0.2),
              my + ty_noise + gaussian(0, 0.15)
            );
            await sleep(16);
          }
          stepTime += freezeMs;
        } else {
          await sleep(Math.max(1, stepMs));
        }
      }

      cx = etx + gaussian(0, 1.5 * fatigue); // landing imprecision
      cy = ety + gaussian(0, 1.5 * fatigue);
      sessionTime += fittsDuration;
    }

    // Aborted: redirect to new target after brief confusion pause
    if (willAbort) {
      await sleep(80 + Math.random() * 250);
      // Brief backward micro-movement (second-guessing)
      if (Math.random() < 0.5) {
        await page.mouse.move(cx - gaussian(0, 15), cy - gaussian(0, 10));
        await sleep(40 + Math.random() * 80);
      }
    }

    // Dwell: two-phase — initial landing jitter, then resting drift
    const dwellMs = (150 + Math.random() * 1800) * profile.attentionSpan * fatigue;
    const phase1 = dwellMs * 0.3; // landing stabilization
    const phase2 = dwellMs * 0.7; // at-rest

    // Phase 1: damped oscillation as hand settles (like underdamped spring)
    const landingSteps = Math.ceil(phase1 / 16);
    for (let d = 0; d < landingSteps; d++) {
      const decay = Math.exp(-d / landingSteps * 4);
      await page.mouse.move(
        cx + gaussian(0, 1.5 * decay),
        cy + gaussian(0, 1.2 * decay)
      );
      await sleep(16);
    }

    // Phase 2: resting — very slow Brownian drift
    const restSteps = Math.ceil(phase2 / 50);
    let rx = cx, ry = cy;
    for (let d = 0; d < restSteps; d++) {
      rx += gaussian(0, 0.3);
      ry += gaussian(0, 0.2);
      // Slow mean-reversion: hand drifts but not far
      rx += (cx - rx) * 0.05;
      ry += (cy - ry) * 0.05;
      await page.mouse.move(rx, ry);
      await sleep(50);
    }
    cx = rx; cy = ry;

    // Inter-movement gap: bimodal — short gap (quick scan) or long gap (reading)
    const isReading = Math.random() < 0.35;
    const gapMs = isReading
      ? 800 + Math.random() * 2500   // reading pause
      : 80 + Math.random() * 350;    // quick scan gap
    await sleep(gapMs);
    sessionTime += dwellMs + gapMs;
  }
}

function freezeAnimations(id: string): void {
  if (document.getElementById(id)) return;
  const style = document.createElement('style');
  style.id = id;
  style.textContent = `*, *::before, *::after {
    animation-duration: 1ms !important;
    animation-delay: 0ms !important;
    animation-iteration-count: 1 !important;
    animation-fill-mode: forwards !important;
    transition-duration: 1ms !important;
    transition-delay: 0ms !important;
    scroll-behavior: auto !important;
  }`;
  document.head.appendChild(style);
}

/**
 * @param {string} url
 * @param {import('ora').Ora} spinner
 * @param {import('playwright-core').Browser} browser
 * @param {{ slow?: boolean, darkMode?: boolean, mobile?: boolean, reveal?: boolean, wcag?: boolean, screenshotPath?: string, discoverLinks?: number|null, navigationTimeout?: number, stealth?: boolean, userAgent?: string, locale?: string, timezoneId?: string, acceptLanguage?: string, screenSize?: string }} [options]
 * @returns {Promise<BrandingResult>}
 */
export async function extractBranding(url: string, spinner: Spinner, browser: Browser, options: ExtractOptions = {}): Promise<BrandingResult> {
  // let: escalates to the --slow budget automatically, see main-content wait below.
  let timeoutMultiplier = options.slow ? 3 : 1;
  const timeouts = [];
  const readiness: Partial<Record<"hydration" | "stabilization", ReadinessPhase>> = {};
  const degraded: string[] = []; // post-extraction stages that failed but did not abort the run
  const extractorErrors: ExtractorError[] = []; // scoped failures of the parallel extractors

  // Progress lines print only in verbose mode (the main `dembrandt <url>`
  // command). Report commands (drift/init/conformance) pass no verbose flag and
  // stay clean. Warnings are NOT routed through this — they always print.
  const log = (...args: unknown[]) => { if (options.verbose) console.log(...args); };

  spinner.text = "Creating browser context...";

  // locale, screenW and screenH are still needed below for the stealth init
  // script; the rest of the context configuration is built purely in
  // context-config.ts and unit-tested there.
  const locale = options.locale || DEFAULT_LOCALE;
  const { width: screenW, height: screenH } = parseScreenSize(options.screenSize);

  const authUrl = options.authUrl ?? url;
  const origins = authOrigins(authUrl);
  const credentialUrl = credentialUrlFor(url, authUrl);
  const scopedHeaders = parseHeader(options.header);
  const fileSession: AuthSession = options.cookieFile
    ? loadAuthSession(options.cookieFile, credentialUrl)
    : (options.storageState
      ? { cookies: [], storageState: options.storageState, sessionStorage: [] }
      : emptyAuthSession());
  const httpCredentials = options.httpCredentials
    ?? parseBasicAuth(options.basicAuth);
  const sessionWarnings: string[] = [];
  const expired = expiredSessionWarning(fileSession);
  if (expired) { sessionWarnings.push(expired); console.log(color.warning(`  ! Session: ${expired}`)); }
  const hasSession = fileSession.cookies.length > 0 || fileSession.storageState !== null
    || fileSession.sessionStorage.length > 0 || !!options.cookie || (options.sessionCookies?.length ?? 0) > 0;

  const contextOptions = buildContextOptions(
    {
      ...options,
      ...(httpCredentials ? { httpCredentials } : {}),
      ...(fileSession.storageState ? { storageState: fileSession.storageState } : {}),
    },
    origins,
    browser.browserType().name() === 'chromium' ? browser.version() : undefined,
  );

  const context = await browser.newContext(contextOptions as Parameters<Browser['newContext']>[0]);

  // Setup between context creation and the main try/finally below runs outside
  // the finally that closes the context; a throw here (malformed cookie, dead
  // CDP browser at newPage) must still release it or shared browsers leak.
  const closingOnError = async <T>(p: Promise<T>): Promise<T> => {
    try {
      return await p;
    } catch (err) {
      await context.close().catch(() => {});
      throw err;
    }
  };

  const goto = await closingOnError(scopeHeaders(context, scopedHeaders, origins, browser.browserType().name()));

  // storageState already applied its cookies; file-only cookies merge over --cookie.
  const cliCookies = parseCookies(options.cookie, credentialUrl);
  const fileCookies = fileSession.storageState ? [] : fileSession.cookies;
  const extraCookies = options.sessionCookies ?? [];
  const cookiesToAdd = mergeSessionCookies(
    cliCookies,
    mergeSessionCookies(extraCookies, fileCookies),
  );
  if (cookiesToAdd.length > 0) {
    await closingOnError(context.addCookies(cookiesToAdd));
  }
  if (fileSession.sessionStorage.length > 0) {
    await closingOnError(context.addInitScript(sessionStorageInitScript(fileSession.sessionStorage)));
  }

  if (options.stealth) {
    const stealthLocale = locale;
    await closingOnError(context.addInitScript(({ loc, sw, sh }) => {
      Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
      Object.defineProperty(navigator, 'deviceMemory', { get: () => 8 });
      Object.defineProperty(navigator, 'platform', { get: () => 'Win32' });
      Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 0 });
      Object.defineProperty(navigator, 'language', { get: () => loc });
      Object.defineProperty(navigator, 'languages', { get: () => [loc, loc.split('-')[0]] });
      Object.defineProperty(screen, 'width', { get: () => sw });
      Object.defineProperty(screen, 'height', { get: () => sh });
      Object.defineProperty(screen, 'availWidth', { get: () => sw });
      Object.defineProperty(screen, 'availHeight', { get: () => sh - 40 }); // taskbar
      Object.defineProperty(screen, 'colorDepth', { get: () => 24 });
      Object.defineProperty(screen, 'pixelDepth', { get: () => 24 });
      Object.defineProperty(window, 'devicePixelRatio', { get: () => 1 });
      Object.defineProperty(window, 'outerWidth', { get: () => sw });
      Object.defineProperty(window, 'outerHeight', { get: () => sh });

      // plugins/mimeTypes: headless has none, real Chrome has several
      const pluginData = [
        { name: 'Chrome PDF Plugin', filename: 'internal-pdf-viewer', description: 'Portable Document Format' },
        { name: 'Chrome PDF Viewer', filename: 'mhjfbmdgcfjbbpaeojofohoefgiehjai', description: '' },
        { name: 'Native Client', filename: 'internal-nacl-plugin', description: '' },
      ];
      const pluginArray = pluginData.map(p => {
        const plugin = Object.create(Plugin.prototype);
        Object.defineProperty(plugin, 'name', { get: () => p.name });
        Object.defineProperty(plugin, 'filename', { get: () => p.filename });
        Object.defineProperty(plugin, 'description', { get: () => p.description });
        Object.defineProperty(plugin, 'length', { get: () => 0 });
        return plugin;
      });
      Object.defineProperty(navigator, 'plugins', {
        get: () => Object.assign(Object.create(PluginArray.prototype), pluginArray, { length: pluginArray.length }),
      });
      Object.defineProperty(navigator, 'mimeTypes', {
        get: () => Object.assign(Object.create(MimeTypeArray.prototype), { length: 0 }),
      });

      // hasFocus: headless often returns false, real browser returns true
      document.hasFocus = () => true;

      // connection: expose a plausible NetworkInformation object
      if (!(navigator as any).connection) {
        Object.defineProperty(navigator, 'connection', {
          get: () => ({ effectiveType: '4g', rtt: 50, downlink: 10, saveData: false }),
        });
      }

      // history.length: fresh context always 1 — nudge to plausible value
      try {
        Object.defineProperty(history, 'length', { get: () => 2 + Math.floor(Math.random() * 4) });
      } catch {}

      (window as any).chrome = { runtime: {}, loadTimes: () => {}, csi: () => {}, app: {} };
      delete (navigator as any).__proto__.webdriver;
      delete (window as any).cdc_adoQpoasnfa76pfcZLmcfl_Array;
      delete (window as any).cdc_adoQpoasnfa76pfcZLmcfl_Promise;
      delete (window as any).cdc_adoQpoasnfa76pfcZLmcfl_Symbol;

      // Stable-within-session noise: same fingerprint hash on every read per page load,
      // varies across runs. Real hardware is deterministic; Math.random() per-read is not.
      const _sessionSeed = Math.random();
      function sessionNoise(index: number): number {
        const x = Math.sin(_sessionSeed * 9301 + index * 49297 + 233720) * 10000;
        return 1e-7 + (x - Math.floor(x)) * 9e-7;
      }

      // WebGL: headless reports SwiftShader — spoof a plausible GPU string.
      // NVIDIA RTX 3060 on ANGLE/D3D11 is among the most common desktop profiles globally.
      function patchWebGLGetParameter(proto: WebGLRenderingContext) {
        const orig = proto.getParameter;
        proto.getParameter = function(param: number) {
          if (param === 37445) return 'Google Inc. (NVIDIA)';
          if (param === 37446) return 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)';
          return orig.call(this, param);
        };
      }
      patchWebGLGetParameter(WebGLRenderingContext.prototype);
      if (typeof WebGL2RenderingContext !== 'undefined') {
        patchWebGLGetParameter(WebGL2RenderingContext.prototype as unknown as WebGLRenderingContext);
      }

      // Audio fingerprint: OfflineAudioContext hash differs in headless — add stable noise.
      // Wraps startRendering so only fingerprinting renders see noise; regular AudioBuffer
      // usage (game audio, music players) is unaffected. Noise is session-stable so
      // consecutive reads from the same page produce the same hash.
      if (typeof OfflineAudioContext !== 'undefined') {
        const origStartRendering = OfflineAudioContext.prototype.startRendering;
        OfflineAudioContext.prototype.startRendering = function() {
          const result = origStartRendering.call(this);
          return result.then((buffer: AudioBuffer) => {
            const data = buffer.getChannelData(0);
            for (let i = 0; i < Math.min(data.length, 20); i++) {
              data[i] += sessionNoise(i);
            }
            return buffer;
          });
        };
      }
    }, { loc: stealthLocale, sw: screenW, sh: screenH }));
  }

  const page = await closingOnError(context.newPage());
  const domViewport = options.mobile ? { width: 390, height: 844 } : { width: screenW, height: screenH };
  if (options.domOnly) await closingOnError(page.setViewportSize(domViewport));
  const failedUrl = trackNavigation(page);
  const openRequests = watchRequests(page);
  const warnIfOffSite = () => {
    const unsent = authScopeWarning(page.url(), origins, !!httpCredentials || Object.keys(scopedHeaders).length > 0);
    if (!unsent || sessionWarnings.includes(unsent)) return;
    sessionWarnings.push(unsent);
    console.log(color.warning(`  ! Session: ${unsent}`));
  };
  await watchTechSources(page).catch(() => {});
  await watchForms(page).catch(() => {});

  // Track font requests to identify self-hosted custom fonts
  const fontRequests = new Set<string>();
  const thirdPartyFontHosts = ['fonts.googleapis.com', 'fonts.gstatic.com', 'typekit.net',
    'adobe.com', 'fonts.com', 'cloud.typography.com', 'fast.fonts.net', 'use.fontawesome.com',
    'kit.fontawesome.com', 'pro.fontawesome.com'];
  page.on('response', (response) => {
    const resUrl = response.url();
    const ct = response.headers()['content-type'] || '';
    if (ct.includes('font') || resUrl.match(/\.(woff2?|ttf|otf|eot)(\?|$)/i)) {
      try {
        const host = new URL(resUrl).hostname;
        const isThirdParty = thirdPartyFontHosts.some(h => host.includes(h));
        if (!isThirdParty) fontRequests.add(resUrl);
      } catch {}
    }
  });

  try {
    let attempts = 0;
    const maxAttempts = 2;
    let lastNavigationStatus: number | null = null;
    let lastContentLength = 0;

    while (attempts < maxAttempts) {
      attempts++;
      spinner.text = `Navigating to ${url} (attempt ${attempts}/${maxAttempts})...`;
      try {
        const initialUrl = url;
        const navigationResponse = await goto(page, url, {
          waitUntil: "domcontentloaded",
          timeout: (options.navigationTimeout || 20000) * timeoutMultiplier,
        });
        lastNavigationStatus = navigationResponse ? navigationResponse.status() : null;
        const finalUrl = page.url();

        if (initialUrl !== finalUrl) {
          spinner.stop();
          const initialDomain = new URL(initialUrl).hostname;
          const finalDomain = new URL(finalUrl).hostname;
          if (initialDomain !== finalDomain) {
            console.log(color.warning(`  ! Page redirected to different domain:`));
            console.log(chalk.dim(`    From: ${initialUrl}`));
            console.log(chalk.dim(`    To:   ${finalUrl}`));
            const rejected = sessionRedirectWarning(finalUrl, url, hasSession && !options.login);
            if (rejected) { sessionWarnings.push(rejected); console.log(color.warning(`  ! Session: ${rejected}`)); }
          } else if (!options.domOnly) {
            console.log(color.info(`  i Page redirected within same domain:`));
            console.log(chalk.dim(`    From: ${initialUrl}`));
            console.log(chalk.dim(`    To:   ${finalUrl}`));
          }
          spinner.start();
        }

        spinner.stop();
        log(color.success(`  ✓ Page loaded`));

        if (options.login && attempts === 1) {
          await waitForEnter();
          if (isOffTarget(page.url(), url)) {
            await waitForEnter(undefined, undefined,
              `The browser is on ${new URL(page.url()).host}, not ${new URL(url).host}. Finish signing in, or press Enter again to extract this page as is…\n`);
          }
          if (options.saveStorageState) {
            const state = await context.storageState();
            const perTab = await Promise.all(context.pages().map(async (p) => ({
              origin: new URL(p.url()).origin,
              sessionStorage: await p.evaluate(readSessionStorage).catch(() => []),
            })));
            writeSessionFile(options.saveStorageState, serializeStorageState(state, perTab));
            log(color.success(`  ✓ Storage state saved to ${options.saveStorageState}`));
          }
        }

        spinner.start("Waiting for body content to render...");
        try {
          await page.waitForFunction(
            () => document.body && document.body.children.length > 0,
            undefined,
            { timeout: Math.min((options.navigationTimeout || 20000) * timeoutMultiplier, 30000) }
          );
          spinner.stop();
          log(color.success(`  ✓ Body content rendered`));
        } catch {
          spinner.stop();
          console.log(color.warning(`  ! Body content timeout (continuing)`));
          timeouts.push('Body content rendering');
        }

        spinner.start("Waiting for SPA hydration...");
        if (options.domOnly) {
          // Frozen animations end before the read.
          await page.waitForLoadState('load', { timeout: 4000 * timeoutMultiplier }).catch(() => {});
          await page.evaluate(freezeAnimations, FREEZE_STYLE_ID).catch(() => {});
          readiness.hydration = await waitForQuiet(page, openRequests, 5000 * timeoutMultiplier, 250);
        } else {
          readiness.hydration = await waitForSettled(page, 8000 * timeoutMultiplier);
        }
        spinner.stop();
        log(color.success(`  ✓ Hydration settled (${(readiness.hydration.ms / 1000).toFixed(1)}s)`));

        spinner.start("Waiting for main content...");
        // Framework-agnostic: any sizable rendered block, not a specific selector list.
        const hasRenderedContent = () => document.body && [...document.body.querySelectorAll('*')].some(el => {
          if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'LINK' || el.tagName === 'META') return false;
          const r = el.getBoundingClientRect();
          if (r.width <= 200 || r.height <= 100) return false;
          const style = getComputedStyle(el);
          if (style.visibility === 'hidden' || style.display === 'none' || parseFloat(style.opacity) === 0) return false;
          return true;
        });
        const showsText = () => document.body?.innerText.trim().length > 100;
        // The structure of a short page is its text; only the design needs a sizable block.
        const contentCheck = options.domOnly && await page.evaluate(showsText).catch(() => false) ? showsText : hasRenderedContent;
        const finishedLocally = pageIsLocal(page.url()) && (options.domOnly ? readiness.hydration.endedBy === 'quiet' : isFinished(readiness.hydration));
        try {
          await page.waitForFunction(contentCheck, undefined, { timeout: 10000 * timeoutMultiplier });
          spinner.stop();
          log(color.success(`  ✓ Main content detected`));
        } catch {
          spinner.stop();
          if (finishedLocally) {
            log(color.success(`  ✓ Small page, already finished`));
          } else if (timeoutMultiplier === 1) {
            timeoutMultiplier = 3;
            console.log(color.warning(`  ! Main content slow to render, switching to --slow-equivalent timeouts for the rest of this run...`));
          } else {
            console.log(color.warning(`  ! Main content still slow, giving it one more moment...`));
          }
          if (!finishedLocally) try {
            await page.waitForFunction(contentCheck, undefined, { timeout: 10000 * timeoutMultiplier });
            log(color.success(`  ✓ Main content detected on retry`));
          } catch {
            console.log(color.warning(`  ! Main content timeout (continuing)`));
            timeouts.push('Main content selector');
          }
        }

        if (options.stealth) {
          await simulateHumanMouse(page);
        }

        spinner.start("Scrolling page to trigger lazy content...");
        const scrollThrough = (everyFrame: boolean) => page.evaluate(async (everyFrame) => {
          const root = document.documentElement.style;
          root.setProperty('scroll-behavior', 'auto', 'important');
          const scrollStep = 600;
          const maxHeight = Math.min(document.body.scrollHeight, 30000);
          let y = 0;
          while (y < maxHeight) {
            y = Math.min(y + scrollStep, maxHeight);
            window.scrollTo(0, y);
            await new Promise(r => { setTimeout(r, everyFrame ? 50 : 100); if (everyFrame) requestAnimationFrame(r); });
          }
          window.scrollTo(0, 0);
          root.removeProperty('scroll-behavior');
        }, everyFrame);
        const elements = () => page.evaluate(() => document.querySelectorAll('*').length);
        const before = options.domOnly ? await elements() : 0;
        await scrollThrough(!!options.domOnly && !options.slow);
        if (options.domOnly && openRequests() > 0) {
          await waitForQuiet(page, openRequests, 3000 * timeoutMultiplier, 250);
          // A list that loads more as it is scrolled needs the pace of a full run.
          if (await elements() > before * 1.1) await scrollThrough(false);
        }
        spinner.stop();
        log(color.success(`  ✓ Full page scrolled (lazy content triggered)`));

        spinner.start("Dismissing cookie consent banners...");
        await blockFormSubmits(page);
        const dismissed = await dismissConsent(page);
        spinner.stop();
        if (dismissed) {
          log(color.success(`  ✓ Cookie banner dismissed (${dismissed})`));
          await page.waitForTimeout(options.domOnly ? 300 : 600);
        } else if (!options.domOnly) {
          console.log(color.info(`  i No cookie banner detected`));
        }
        await removeConsent(page);

        spinner.start("Dismissing region/interstitial modals...");
        // Defensive throughout: this runs on hostile third-party DOM, and a
        // click can navigate the page (destroying the execution context). Every
        // step is isolated so one failure never aborts extraction, and the
        // page.evaluate call itself is guarded on the Node side.
        let modalActions: string[] = [];
        try {
          modalActions = await page.evaluate(async () => {
            const actions: string[] = [];
            const MAX_CANDIDATES = 60; // bound work on pathological DOMs
            const TEXT_CAP = 80; // cap before regex to avoid wasted work

            const isVisible = (el: Element | null): boolean => {
              try {
                if (!el) return false;
                const h = el as HTMLElement;
                return (
                  h.offsetParent !== null ||
                  (typeof h.getClientRects === "function" && h.getClientRects().length > 0)
                );
              } catch {
                return false;
              }
            };
            const leavesPage = (el: Element): boolean => {
              try {
                const link = el.closest('a[href]');
                const href = link?.getAttribute('href') ?? '';
                if (!href || href.startsWith('#') || /^javascript:/i.test(href)) return false;
                const target = new URL(href, location.href);
                return target.origin !== location.origin;
              } catch { return false; }
            };
            const safeClick = (el: Element | null): boolean => {
              try {
                if (el && leavesPage(el)) return false;
                if (el && typeof (el as HTMLElement).click === "function") {
                  (el as HTMLElement).click();
                  return true;
                }
              } catch {}
              return false;
            };

            // Pass 1 — close affordances. Region/locale selectors, newsletter
            // and promo popups, and app-install banners block the page and have
            // no bearing on branding. Close them rather than making a choice.
            const closeSelectors = [
              // Region / locale modals (e.g. uk-region-modal__close)
              '[data-modal-close]',
              '[class*="region-modal"] [class*="close"]',
              '[class*="region"][class*="modal"] button[aria-label*="close" i]',
              '[class*="locale"][class*="modal"] [class*="close"]',
              // Newsletter / promo / discount popups (vendor-specific)
              '.klaviyo-close-form',
              '.privy-close', '[class*="privy"] [class*="close"]',
              '[id^="om-"] .popup-close', '[id^="om-"] [class*="close"]',
              '[class*="newsletter"] [aria-label*="close" i]',
              '[class*="newsletter"] [class*="close"]',
              '[class*="subscribe"] [aria-label*="close" i]',
              '[class*="popup"] button[aria-label*="close" i]',
              '[class*="popup"] button[class*="close"]',
              // App-install / smart banners (render under --mobile)
              '[class*="smart-banner"] [class*="close"]',
              '[class*="app-banner"] [class*="dismiss"]',
              '[class*="app-banner"] [class*="close"]',
              // Generic modal/dialog close affordances
              '[role="dialog"] button[aria-label*="close" i]',
              '[class*="modal"] button[aria-label*="close" i]',
              '[class*="modal"] button[class*="close"]',
              '[class*="overlay"] button[aria-label*="close" i]',
              'button[aria-label="Close" i]',
              '[data-dismiss="modal"]',
            ];
            try {
              for (const sel of closeSelectors) {
                try {
                  const el = document.querySelector(sel);
                  if (el && isVisible(el) && safeClick(el)) {
                    actions.push(`close:${sel}`);
                    break;
                  }
                } catch {}
              }
            } catch {}

            // Pass 2 — age gates. Alcohol/cannabis/tobacco gates have no close
            // button; they require an affirmative click. Match button text and
            // scope to a visible gate container so we never hit a "No" / decline
            // path that redirects away.
            const affirmative =
              /^(yes|enter|i am over|i'?m over|over 18|over 21|18\+|21\+|enter site|i am of age|confirm.*age|agree)/i;
            const decline = /\b(no|under|exit|leave|decline)\b/i;
            const gateContainers = [
              '[class*="age"][class*="gate"]',
              '[class*="age"][class*="verif"]',
              '[class*="age-check"]',
              '[id*="age"][class*="modal"]',
              '[role="dialog"][class*="age"]',
            ];
            try {
              gate: for (const csel of gateContainers) {
                let container: Element | null = null;
                try { container = document.querySelector(csel); } catch {}
                if (!container || !isVisible(container)) continue;
                let candidates: Element[] = [];
                try {
                  candidates = Array.from(
                    container.querySelectorAll(
                      'button, a, [role="button"], input[type="submit"], input[type="button"]'
                    )
                  ).slice(0, MAX_CANDIDATES);
                } catch {}
                for (const el of candidates) {
                  try {
                    if (!isVisible(el)) continue;
                    const raw =
                      el.textContent ||
                      (el as HTMLInputElement).value ||
                      el.getAttribute("aria-label") ||
                      "";
                    const text = String(raw).trim().slice(0, TEXT_CAP);
                    if (!text) continue;
                    if (affirmative.test(text) && !decline.test(text)) {
                      if (safeClick(el)) {
                        actions.push(`age-gate:${csel}`);
                        break gate;
                      }
                    }
                  } catch {}
                }
              }
            } catch {}

            return actions;
          });
        } catch (err) {
          // A click navigated the page and destroyed the execution context.
          // That is a successful dismissal, not a failure — note it and move on;
          // the stabilization wait below absorbs the navigation.
          modalActions = ["dismissed (page navigated)"];
        }
        spinner.stop();
        if (modalActions.length > 0) {
          log(color.success(`  ✓ Interstitial dismissed (${modalActions.join(", ")})`));
          try { await page.waitForTimeout(600); } catch {}
        } else if (!options.domOnly) {
          console.log(color.info(`  i No interstitial modal detected`));
        }

        spinner.start("Final content stabilization...");
        readiness.stabilization = options.domOnly
          ? await waitForQuiet(page, openRequests, 6000 * timeoutMultiplier, 400)
          : await waitForSettled(page, 4000 * timeoutMultiplier, 400);
        warnIfOffSite();
        spinner.stop();
        log(color.success(`  ✓ Page fully loaded and stable`));

        spinner.start("Validating page content...");
        const [contentLength, showsSomething] = await page.evaluate((): [number, boolean] => [
          document.body.textContent.length,
          document.body.innerText.trim().length > 0 || [...document.querySelectorAll('img, svg, canvas, video, input')].some((el) => el.getBoundingClientRect().width > 0),
        ]);
        lastContentLength = contentLength;
        spinner.stop();

        if (contentLength > 100 || (finishedLocally && showsSomething)) {
          log(color.success(`  ✓ Content validated: ${contentLength} chars`));
          break;
        }

        spinner.warn(`Page seems empty (attempt ${attempts}/${maxAttempts}), retrying...`);
        console.log(color.warning(`  ! Content length: ${contentLength} chars (expected >100)`));
        await page.waitForTimeout(3000 * timeoutMultiplier);
      } catch (err) {
        if (attempts >= maxAttempts) {
          console.error(`  ↳ Failed after ${maxAttempts} attempts`);
          console.error(`  ↳ Last error: ${err.message}`);
          console.error(`  ↳ URL: ${url}`);
          throw err;
        }
        spinner.warn(`Navigation failed (attempt ${attempts}/${maxAttempts}), retrying...`);
        console.log(`  ↳ Error: ${err.message}`);
        await page.waitForTimeout(3000 * timeoutMultiplier);
      }
    }

    spinner.stop();
    const errorPage = await throwIfBlocked(page, lastNavigationStatus);
    if (errorPage) log(color.warning('  ! This looks like an error page, so the design may not be the site\'s own'));

    if (options.domOnly) {
      if (options.screenshotPath) await page.screenshot({ path: options.screenshotPath }).catch(() => console.log(color.warning('  ! The screenshot could not be taken')));
      const read = await page.evaluate(readDom);
      const meta = { snapshotId: randomUUID(), dembrandtVersion: options._version, viewport: domViewport, ...(errorPage && { errorPage }) };
      const result = { url: page.url(), extractedAt: new Date().toISOString(), meta } as unknown as BrandingResult;
      attachDom(result, toDomYaml(read, meta));
      if (options.discoverLinks) result._discoveredLinks = await discoverLinks(page, page.url(), options.discoverLinks, () => true).catch(() => []);
      return result;
    }

    // Determinism: drive every animation and transition to its final frame, then
    // hold it. Animated elements (cycling hero swatches, fade-ins) otherwise
    // report a different computed value on each run, producing phantom drift.
    // 1ms duration + iteration-count:1 + fill-mode:forwards snaps finite and
    // infinite animations to a stable end state. Opt out with keepAnimations.
    // Authored durations and easings must be read before the freeze below
    // rewrites every one of them to 1ms.
    const motionStatic = await extractMotionStatic(page).catch(() => null);

    if (!options.keepAnimations) {
      try {
        await page.evaluate(freezeAnimations, FREEZE_STYLE_ID);
        await page.waitForTimeout(200 * timeoutMultiplier);
      } catch {
        // best-effort; never block extraction on animation freezing
      }
    }

    const takeScreenshot = async () => {
      if (!options.screenshotPath) return;
      try {
        await page.screenshot({ path: options.screenshotPath, fullPage: false });
      } catch { degraded.push('screenshot'); }
    };
    if (!options.darkMode) await takeScreenshot();

    log(color.info("\n  Extracting design tokens...\n"));

    // Font readiness is read here, at the moment styles are about to be read:
    // a family still loading (or failed) renders as an OS fallback, and
    // typography from this run must carry that fact (meta.fontsReady) instead
    // of consumers inferring it from generic family names. 'unloaded' faces are
    // declared but never requested — no rendered text uses them — so they are
    // not fallback risks and must not be listed.
    let fontsReady = true;
    let pendingFonts: string[] = [];
    try {
      const fontState = await page.evaluate(() => ({
        status: document.fonts ? document.fonts.status : 'loaded',
        unsettled: document.fonts
          ? Array.from(document.fonts)
              .filter((f) => f.status === 'loading' || f.status === 'error')
              .map((f) => f.family)
          : [],
      }));
      fontsReady = fontState.status === 'loaded' && fontState.unsettled.length === 0;
      pendingFonts = [...new Set(
        fontState.unsettled.map((f) => String(f).replace(/^["']|["']$/g, ''))
      )].sort();
    } catch { /* best-effort; absence of the stamp must never abort extraction */ }

    spinner.start("Analyzing design system (17 parallel tasks)...");
    const domRead = options.dom ? await page.evaluate(readDom).catch((err) => {
      extractorErrors.push({ stage: 'dom', reason: err instanceof Error ? err.message : String(err) });
      return null;
    }) : null;
    const [
      logoResult,
      colors,
      typography,
      spacing,
      borderRadius,
      borders,
      shadows,
      buttons,
      links,
      badges,
      cards,
      navigation,
      sections,
      controls,
      breakpoints,
      iconSystem,
      frameworks,
      siteNameRaw,
      gradients,
      motion,
    ] = await Promise.all([
      guardExtractor('logo', extractLogo(page, url), { logo: null, instances: [], favicons: [], manifest: null }, extractorErrors),
      guardExtractor('colors', extractColors(page), { semantic: {}, palette: [], cssVariables: {}, detected: [], occurrences: [], _raw: [] }, extractorErrors),
      guardExtractor('typography', extractTypography(page), { styles: [], sources: {} }, extractorErrors),
      guardExtractor('spacing', extractSpacing(page), { scaleType: 'unknown', commonValues: [] }, extractorErrors),
      guardExtractor('borderRadius', extractBorderRadius(page), { values: [] }, extractorErrors),
      guardExtractor('borders', extractBorders(page), { combinations: [] }, extractorErrors),
      guardExtractor('shadows', extractShadows(page), [], extractorErrors),
      guardExtractor('buttons', extractButtonStyles(page), [], extractorErrors),
      guardExtractor('links', extractLinkStyles(page), [], extractorErrors),
      guardExtractor('badges', extractBadgeStyles(page), { all: [], byVariant: {} }, extractorErrors),
      guardExtractor('cards', extractCards(page), [], extractorErrors),
      guardExtractor('navigation', extractNavigation(page), [], extractorErrors),
      guardExtractor('sections', extractSections(page), [], extractorErrors),
      guardExtractor('controls', extractControls(page), { iconButtons: [], tabs: [], accordions: [] }, extractorErrors),
      guardExtractor('breakpoints', extractBreakpoints(page), [], extractorErrors),
      guardExtractor('iconSystem', detectIconSystem(page), [], extractorErrors),
      guardExtractor('frameworks', detectFrameworks(page), [], extractorErrors),
      guardExtractor('siteName', extractSiteName(page), null, extractorErrors),
      guardExtractor('gradients', extractGradients(page), [], extractorErrors),
      // The fallback must satisfy Motion in full: the terminal renderer reads
      // motion.animations, so a short default turned an extractor failure into a
      // crash of the whole render.
      guardExtractor('motion', extractMotion(page, motionStatic), { durations: [], easings: [], animations: [], contexts: {}, interactiveDeltas: [] }, extractorErrors),
    ]);

    const inputs = await guardExtractor('inputs', extractInputStyles(page), [], extractorErrors);
    const { logo, instances: logoInstances, favicons, manifest } = logoResult;
    let siteName = siteNameRaw;

    spinner.stop();

    // Per-extractor failures are fault-isolated above and surface in meta.errors
    // during result assembly. Print them once now, after the spinner stops, so a
    // broken extractor is visible during a verbose run without clobbering it.
    for (const e of extractorErrors) {
      log(color.warning(`  ! ${e.stage}: extraction failed (continuing) — ${e.reason}`));
    }

    // Inject manifest theme_color / background_color as high-confidence palette entries
    try {
    if (manifest) {
      const manifestColorEntries = [
        manifest.themeColor && { color: manifest.themeColor, label: 'manifest:theme_color' },
        manifest.backgroundColor && { color: manifest.backgroundColor, label: 'manifest:background_color' },
      ].filter(Boolean);

      const { normalizeCssColor } = await import('../color-parse.js');
      for (const { color: raw, label } of manifestColorEntries) {
        const normalized = normalizeCssColor(raw)?.hex ?? raw.toLowerCase();
        if (!colors.palette.some(c => c.normalized === normalized)) {
          colors.palette.push({ color: raw, normalized, count: 10, confidence: 'high', sources: [label] });
        } else {
          const existing = colors.palette.find(c => c.normalized === normalized);
          if (existing) {
            existing.confidence = 'high';
            if (!existing.sources.includes(label)) existing.sources.push(label);
          }
        }
      }

      if (!siteName && (manifest.name || manifest.shortName)) {
        siteName = manifest.name || manifest.shortName;
      }
    }

    if (manifest) {
      const parts = [
        manifest.themeColor && `theme: ${manifest.themeColor}`,
        manifest.backgroundColor && `bg: ${manifest.backgroundColor}`,
        manifest.name && `name: "${manifest.name}"`,
      ].filter(Boolean);
      log(color.success(`  ✓ Manifest: ${parts.join(', ')}`));
    }
    } catch (e) { degraded.push('manifest'); console.log(color.warning('  ! Manifest injection: failed (continuing)')); }

    // Inject SVG logo fill/stroke colors as high-confidence palette entries
    try {
      if (logoResult.logoColors?.length > 0) {
        const { convertColor } = await import('../colors.js');
        for (const hex of logoResult.logoColors) {
          const existing = colors.palette.find(c => c.normalized === hex);
          if (existing) {
            existing.confidence = 'high';
            if (existing.sources.includes('web component')) existing.count = 10;
            if (!existing.sources.includes('logo')) existing.sources.unshift('logo');
          } else {
            const converted = convertColor(hex);
            const entry: any = { color: hex, normalized: hex, count: 10, confidence: 'high', sources: ['logo'] };
            if (converted) { entry.lch = converted.lch; entry.oklch = converted.oklch; }
            colors.palette.push(entry);
          }
        }
        const primaryEvidence = colors.semanticEvidence?.primary;
        if (primaryEvidence) {
          const primaryHex = colors.semantic.primary ? convertColor(colors.semantic.primary)?.hex : null;
          const logoChromatic = logoResult.logoColors.filter((hex) =>
            hslChroma(hex) > 0.15 && hex !== primaryHex && !primaryEvidence.alternates.some((a) => a.color === hex));
          primaryEvidence.alternates.push(...logoChromatic.map((hex) => ({ color: hex, count: 10, sources: ['logo'] })));
          if (primaryEvidence.decision === 'refused' && logoChromatic.length > 0) {
            primaryEvidence.reason = `${logoChromatic.length} chromatic logo colours of equal weight, none painted as a surface`;
          }
        }
        log(color.success(`  ✓ SVG logo colors: ${logoResult.logoColors.length} injected`));
      }
    } catch (e) { degraded.push('svg-logo-colors'); console.log(color.warning('  ! SVG logo color injection: failed (continuing)')); }

    try { settlePrimary(colors, onPage(buttons)); } catch { degraded.push('primary'); }

    // Inject chromatic gradient stop colours as low-confidence palette entries.
    // Brand gradients (CTA / hero fills) hide real brand colours that never
    // surface as a flat backgroundColor, so the flat-colour palette misses them
    // entirely (the recall gap). Conservative: only reused gradients (count >= 2),
    // only chromatic stops, low confidence, which is enough for downstream ranking
    // to find them without polluting the high-confidence brand palette.
    try {
      const stopColorSet = new Set<string>();
      for (const g of (gradients || [])) {
        if ((g.count || 0) < 2) continue;
        for (const sc of (g.stopColors || [])) stopColorSet.add(sc);
      }
      const stopColors = Array.from(stopColorSet);
      if (stopColors.length) {
        const { normalizeCssColor } = await import('../color-parse.js');
        // Alpha gate matches the old behaviour: stops under 0.3 are decorative.
        const normMap: Record<string, string | null> = {};
        const legacyMap: Record<string, string> = {};
        for (const c of stopColors) {
          const n = normalizeCssColor(c);
          normMap[c] = n && n.alpha >= 0.3 ? n.hex : null;
          if (n) legacyMap[c] = n.legacy;
        }

        const { convertColor } = await import('../colors.js');
        const chromaOf = hslChroma;

        let injected = 0;
        for (const raw of stopColors) {
          const normalized = normMap[raw];
          if (!normalized || !/^#[0-9a-f]{6}$/.test(normalized)) continue;
          if (chromaOf(normalized) < 0.2) continue;                          // skip neutral/decorative stops
          if (colors.palette.some(c => c.normalized === normalized)) continue;
          // Legacy serialisation, not the raw stop string: gradient stops on
          // modern sites serialise as oklab()/color() and must not leak.
          const colorOut = /^(#|rgba?\()/i.test(raw) ? raw : (legacyMap[raw] ?? normalized);
          const entry: any = { color: colorOut, normalized, count: 2, confidence: 'low', sources: ['gradient'] };
          const converted = convertColor(normalized);
          if (converted) { entry.lch = converted.lch; entry.oklch = converted.oklch; }
          colors.palette.push(entry);
          injected++;
        }
        if (injected) log(color.success(`  ✓ Gradient colors: ${injected} injected`));
      }
    } catch (e) { degraded.push('gradient-colors'); console.log(color.warning('  ! Gradient color injection: failed (continuing)')); }

    console.log(colors.palette.length > 0 ? color.success(`  ✓ Colors: ${colors.palette.length} found`) : color.warning(`  ! Colors: 0 found`));
    console.log(typography.styles.length > 0 ? color.success(`  ✓ Typography: ${count(typography.styles.length, 'style')}`) : color.warning(`  ! Typography: 0 styles`));
    console.log(spacing.commonValues.length > 0 ? color.success(`  ✓ Spacing: ${count(spacing.commonValues.length, 'value')}`) : color.warning(`  ! Spacing: 0 values`));
    console.log(borderRadius.values.length > 0 ? color.success(`  ✓ Border radius: ${count(borderRadius.values.length, 'value')}`) : color.warning(`  ! Border radius: 0 values`));

    const bordersTotal = (borders?.combinations?.length || 0);
    console.log(bordersTotal > 0 ? color.success(`  ✓ Borders: ${count(bordersTotal, 'combination')}`) : color.warning(`  ! Borders: 0 found`));
    console.log(shadows.length > 0 ? color.success(`  ✓ Shadows: ${shadows.length} found`) : color.warning(`  ! Shadows: 0 found`));
    console.log(buttons.length > 0 ? color.success(`  ✓ Buttons: ${count(buttons.length, 'variant')}`) : color.warning(`  ! Buttons: 0 variants`));
    console.log(inputs.text?.length > 0 ? color.success(`  ✓ Inputs: found`) : color.warning(`  ! Inputs: 0 styles`));
    console.log(links.length > 0 ? color.success(`  ✓ Links: ${count(links.length, 'style')}`) : color.warning(`  ! Links: 0 styles`));
    console.log(breakpoints.length > 0 ? color.success(`  ✓ Breakpoints: ${breakpoints.length} detected`) : color.warning(`  ! Breakpoints: 0 detected`));
    console.log(iconSystem.length > 0 ? color.success(`  ✓ Icon systems: ${iconSystem.length} detected`) : color.warning(`  ! Icon systems: 0 detected`));
    console.log(frameworks.length > 0 ? color.success(`  ✓ Frameworks: ${frameworks.length} detected`) : color.warning(`  ! Frameworks: 0 detected`));
    console.log(gradients.length > 0 ? color.success(`  ✓ Gradients: ${gradients.length} found`) : color.info(`  · Gradients: 0 found`));
    console.log(motion.durations.length > 0 ? color.success(`  ✓ Motion: ${count(motion.durations.length, 'duration')}, ${count(motion.easings.length, 'easing')}`) : color.info(`  · Motion: none detected`));
    console.log();

    // Hover/focus state extraction
    const hoverFocusColors = [];
    const interactiveStatePairs = []; // { fg, bg, state, tag } — raw rgb strings, normalized later (consumed by WCAG stage)
    try {
    spinner.start("Extracting hover/focus state colors...");

    function splitMultiValueColors(colorValue) {
      if (!colorValue) return [];
      const colorRegex = /(#[0-9a-f]{3,8}|rgba?\([^)]+\)|hsla?\([^)]+\))/gi;
      const matches = colorValue.match(colorRegex) || [colorValue];
      return matches.filter(c =>
        c !== 'transparent' && c !== 'rgba(0, 0, 0, 0)' && c !== 'rgba(0,0,0,0)' && c.length > 3
      );
    }

    const controls = await findControls(page, `
      a, button, input, textarea, select,
      [role="button"], [role="link"], [role="tab"], [role="menuitem"], [role="switch"],
      [role="checkbox"], [role="radio"], [role="textbox"], [role="searchbox"], [role="combobox"],
      [aria-pressed], [aria-expanded], [aria-current],
      [tabindex]:not([tabindex="-1"])
    `);
    const restoreScroll = await saveScroll(controls);
    const sampled = await sampleInteractive(controls, { limit: 20, scroll: true });
    await restoreScroll();

    const deadline = Date.now() + 15_000 * timeoutMultiplier;
    for (const element of sampled) {
      if (Date.now() > deadline) break;
      try {
        const isVisible = await element.evaluate(el => {
          const rect = el.getBoundingClientRect();
          const style = getComputedStyle(el);
          return rect.width > 0 && rect.height > 0 &&
            style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0';
        });
        if (!isVisible) continue;

        // Scrolling there first: what the page changes on scroll is not a hover.
        const cover = await uncover(element);
        await pointerAway(page, element);
        await page.waitForTimeout(50 * timeoutMultiplier);
        await transitionsSettled(element);
        const beforeState = await element.evaluate(el => {
          function findBg(node) {
            while (node && node.tagName !== 'HTML') {
              const bg = getComputedStyle(node).backgroundColor;
              if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg;
              node = node.parentElement;
            }
            return null;
          }
          const computed = getComputedStyle(el);
          return { color: computed.color, backgroundColor: computed.backgroundColor, resolvedBg: findBg(el), borderColor: computed.borderColor, tag: el.tagName.toLowerCase(), fontSize: parseFloat(computed.fontSize), fontWeight: parseInt(computed.fontWeight, 10) };
        }).catch(() => null);
        if (!beforeState) { await cover(); continue; }

        const hovered = await element.hover({ timeout: 1000 * timeoutMultiplier }).then(() => true).catch(() => false);
        await page.waitForTimeout(100 * timeoutMultiplier);
        await transitionsSettled(element);

        const afterHover = await element.evaluate(el => {
          function findBg(node) {
            while (node && node.tagName !== 'HTML') {
              const bg = getComputedStyle(node).backgroundColor;
              if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg;
              node = node.parentElement;
            }
            return null;
          }
          const computed = getComputedStyle(el);
          return { color: computed.color, backgroundColor: computed.backgroundColor, resolvedBg: findBg(el), borderColor: computed.borderColor };
        }).catch(() => null);

        await cover();
        if (!afterHover) continue;

        if (afterHover.color !== beforeState.color && afterHover.color !== 'rgba(0, 0, 0, 0)' && afterHover.color !== 'transparent') {
          hoverFocusColors.push({ color: afterHover.color, property: 'color', state: 'hover', element: beforeState.tag });
        }
        if (afterHover.backgroundColor !== beforeState.backgroundColor && afterHover.backgroundColor !== 'rgba(0, 0, 0, 0)' && afterHover.backgroundColor !== 'transparent') {
          hoverFocusColors.push({ color: afterHover.backgroundColor, property: 'background-color', state: 'hover', element: beforeState.tag });
        }
        if (afterHover.borderColor !== beforeState.borderColor) {
          const hoverBorderColors = splitMultiValueColors(afterHover.borderColor);
          const beforeBorderColors = splitMultiValueColors(beforeState.borderColor);
          hoverBorderColors.forEach(color => {
            if (!beforeBorderColors.includes(color)) {
              hoverFocusColors.push({ color, property: 'border-color', state: 'hover', element: beforeState.tag });
            }
          });
        }

        // Collect hover contrast pair only if hover actually changed styles
        const hoverFg = afterHover.color;
        const hoverBg = afterHover.resolvedBg;
        if (hovered && hoverFg && hoverBg && (hoverFg !== beforeState.color || hoverBg !== beforeState.resolvedBg)) {
          interactiveStatePairs.push({ fg: hoverFg, bg: hoverBg, state: 'hover', tag: beforeState.tag, fontSize: beforeState.fontSize, fontWeight: beforeState.fontWeight });
        }

        if (['input', 'textarea', 'select', 'button', 'a'].includes(beforeState.tag)) {
          try {
            await page.mouse.move(0, 0);
            // ElementHandle.focus() takes no options; the focus is synchronous.
            await element.focus();
            await page.waitForTimeout(100 * timeoutMultiplier);
            await transitionsSettled(element);
            const afterFocus = await element.evaluate(el => {
              function findBg(node) {
                while (node && node.tagName !== 'HTML') {
                  const bg = getComputedStyle(node).backgroundColor;
                  if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg;
                  node = node.parentElement;
                }
                return null;
              }
              const computed = getComputedStyle(el);
              return { color: computed.color, backgroundColor: computed.backgroundColor, resolvedBg: findBg(el), borderColor: computed.borderColor, outlineColor: computed.outlineColor };
            });
            if (afterFocus.outlineColor && afterFocus.outlineColor !== 'rgba(0, 0, 0, 0)' && afterFocus.outlineColor !== 'transparent' && afterFocus.outlineColor !== beforeState.color) {
              hoverFocusColors.push({ color: afterFocus.outlineColor, property: 'outline-color', state: 'focus', element: beforeState.tag });
            }
            if (afterFocus.borderColor !== beforeState.borderColor && afterFocus.borderColor !== afterHover.borderColor) {
              const focusBorderColors = splitMultiValueColors(afterFocus.borderColor);
              const beforeBorderColors = splitMultiValueColors(beforeState.borderColor);
              focusBorderColors.forEach(color => {
                if (!beforeBorderColors.includes(color)) {
                  hoverFocusColors.push({ color, property: 'border-color', state: 'focus', element: beforeState.tag });
                }
              });
            }

            // Collect focus contrast pair
            const focusFg = afterFocus.color;
            const focusBg = afterFocus.resolvedBg;
            if (focusFg && focusBg && (focusFg !== beforeState.color || focusBg !== beforeState.resolvedBg)) {
              interactiveStatePairs.push({ fg: focusFg, bg: focusBg, state: 'focus', tag: beforeState.tag, fontSize: beforeState.fontSize, fontWeight: beforeState.fontWeight });
            }
          } catch (e) {}
        }
      } catch (e) {}
    }

    // Collect disabled element pairs
    try {
      const disabledPairs = await page.evaluate(() => {
        function findBg(node) {
          while (node && node.tagName !== 'HTML') {
            const bg = getComputedStyle(node).backgroundColor;
            if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return bg;
            node = node.parentElement;
          }
          return null;
        }
        const els = document.querySelectorAll('button[disabled], input[disabled], [aria-disabled="true"], [disabled]');
        const pairs = [];
        for (const el of Array.from(els).slice(0, 10)) {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const s = getComputedStyle(el);
          const fg = s.color;
          const bg = findBg(el);
          if (fg && bg) pairs.push({ fg, bg, state: 'disabled', tag: el.tagName.toLowerCase() });
        }
        return pairs;
      });
      interactiveStatePairs.push(...disabledPairs);
    } catch (e) {}

    await page.mouse.move(0, 0).catch(() => {});
    await restoreScroll();

    // Normalize hover/focus colors through the spec parser; unresolvable or
    // near-transparent values are dropped rather than leaked as raw strings.
    const { normalizeCssColor: normHover } = await import('../color-parse.js');
    hoverFocusColors.forEach(({ color, property }) => {
      if (!color) return;
      const n = normHover(color);
      if (!n || n.alpha < 0.05) return;
      const normalized = n.hex;
      const isDuplicate = colors.palette.some((c) => c.normalized === normalized);
      if (!isDuplicate) {
        if (property !== 'background-color') {
          const hex = normalized.replace('#', '');
          const r = parseInt(hex.substring(0, 2), 16);
          const g = parseInt(hex.substring(2, 4), 16);
          const b = parseInt(hex.substring(4, 6), 16);
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const saturation = max === 0 ? 0 : (max - min) / max;
          if (saturation > 0.3) return;
        }
        const colorOut = /^(#|rgba?\()/i.test(color) ? color : n.legacy;
        colors.palette.push({ color: colorOut, normalized, count: 1, confidence: "medium", sources: ["hover/focus"] });
      }
    });

    spinner.stop();
    console.log(hoverFocusColors.length > 0 ?
      color.success(`  ✓ Hover/focus: ${hoverFocusColors.length} state colors found`) :
      color.warning(`  ! Hover/focus: 0 state colors found`));
    } catch (e) { spinner.stop(); degraded.push('hover-focus'); console.log(color.warning('  ! Hover/focus: failed (continuing)')); }

    try {
      spinner.start("Measuring component states...");
      await measureComponentStates(page, { buttons, inputs, links, badges, cards, navigation, ...controls }, { budgetMs: 10_000 * timeoutMultiplier });
      spinner.stop();
      const entries = [...buttons, ...links, ...Object.values(inputs).flat() as object[], ...badges.all];
      const changing = entries.filter((e: { states?: Record<string, unknown> }) => ['hover', 'focus', 'active'].some((s) => e.states?.[s])).length;
      log(changing > 0 ? color.success(`  ✓ States: ${changing} of ${count(entries.length, 'component')} change on hover, focus or press`) : color.info('  · States: none found'));
    } catch (e) { spinner.stop(); degraded.push('component-states'); log(color.warning('  ! States: failed (continuing)')); }

    // Dark mode
    if (options.darkMode) {
      try {
      spinner.start("Extracting dark mode colors...");
      await switchToDark(page, 3000 * timeoutMultiplier, 500 * timeoutMultiplier).finally(takeScreenshot);

      const darkModeColors = await extractColors(page);
      const darkModeButtons = await extractButtonStyles(page);
      const darkModeLinks = await extractLinkStyles(page);

      settlePrimary(darkModeColors, onPage(darkModeButtons), colors.palette);
      const mergedPalette = [...colors.palette];
      darkModeColors.palette.forEach((darkColor) => {
        const isDuplicate = mergedPalette.some((c) => c.normalized === darkColor.normalized);
        if (!isDuplicate) mergedPalette.push({ ...darkColor, source: "dark-mode" });
      });
      colors.palette = mergedPalette;
      Object.assign(colors.semantic, darkModeColors.semantic);
      for (const [role, ev] of Object.entries(darkModeColors.semanticEvidence ?? {})) {
        if (darkModeColors.semantic[role]) (colors.semanticEvidence ??= {})[role] = ev;
      }
      followPrimary(colors);
      cards.splice(0, cards.length, ...await extractCards(page));
      navigation.splice(0, navigation.length, ...await extractNavigation(page));
      buttons.push(...darkModeButtons.map((btn) => ({ ...btn, source: btn.source ?? "dark-mode" })));
      links.push(...darkModeLinks.map((link) => ({ ...link, source: "dark-mode" })));
      sections.splice(0, sections.length, ...await guardExtractor('sections', extractSections(page), sections.slice(), extractorErrors));
      Object.assign(controls, await guardExtractor('controls', extractControls(page), controls, extractorErrors));

      spinner.stop();
      log(color.success(`  ✓ Dark mode: +${count(darkModeColors.palette.length, 'color')}`));
      } catch (e) { spinner.stop(); degraded.push('dark-mode'); log(color.warning('  ! Dark mode: failed (continuing)')); }
    }

    // Mobile viewport
    if (options.mobile) {
      try {
      spinner.start("Extracting mobile viewport colors...");
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(500 * timeoutMultiplier);

      const mobileColors = await extractColors(page);
      const mergedPalette = [...colors.palette];
      mobileColors.palette.forEach((mobileColor) => {
        const isDuplicate = mergedPalette.some((c) => c.normalized === mobileColor.normalized);
        if (!isDuplicate) mergedPalette.push({ ...mobileColor, source: "mobile" });
      });
      colors.palette = mergedPalette;

      spinner.stop();
      log(color.success(`  ✓ Mobile: +${count(mobileColors.palette.length, 'color')}`));
      } catch (e) { spinner.stop(); degraded.push('mobile'); log(color.warning('  ! Mobile: failed (continuing)')); }
      // Restore the configured viewport: every later pass (reveal, screenshot)
      // and meta.viewport describe the desktop run, not the mobile detour.
      try {
        await page.setViewportSize({ width: screenW, height: screenH });
        await page.waitForTimeout(500 * timeoutMultiplier);
      } catch {}
    }

    // Runs outside the parallel block: the 404 probe navigates, which would move
    // the page under the other extractors.
    let voiceResult: VoiceResult = { voice: null };
    if (options.voice) {
      spinner.start("Extracting voice...");
      try {
        const { collectVoice } = await import('../voice/index.js');
        voiceResult = await collectVoice(page, url, { probeTimeout: 15000 * timeoutMultiplier });
        spinner.stop();
        if (voiceResult.voice) {
          const { wordCount, sentenceCount } = voiceResult.voice.metrics.structural;
          if (voiceResult.voice.belowWordFloor) {
            log(color.warning(`  ! voice: ${count(wordCount, 'word')}, below the reliability floor — metrics may be noisy`));
          } else if (options.verbose) {
            log(chalk.dim(`  voice: ${count(voiceResult.voice.fragments.length, 'fragment')}, ${count(wordCount, 'word')}, ${count(sentenceCount, 'sentence')}`));
          }
        } else {
          log(color.warning(`  ! voice: skipped (${voiceResult.voiceSkipped})`));
        }
      } catch (err) {
        spinner.stop();
        extractorErrors.push({ stage: 'voice', reason: err instanceof Error ? err.message : String(err) });
        // 'error', not 'no-text': a failure must not read as an empty page.
        voiceResult = { voice: null, voiceSkipped: 'error' };
      }
    }

    let wcag: WcagPair[] = [];
    let ungraded = 0;
    if (options.wcag) {
      spinner.start("Analyzing WCAG contrast pairs...");
      try {
        const { gradeContrast, isLargeScale, passesAA } = await import('../colors.js');
        const { parseCssColor, serializeHex } = await import('../color-parse.js');

        function calcPair(fgRaw: string, bgRaw: string, extra: Partial<WcagPair> = {}): WcagPair | null {
          const back = parseCssColor(bgRaw);
          const text = parseCssColor(fgRaw);
          if (!back || !text || back.a < 0.999) return null;
          const mix = (over: number, under: number) => over * text.a + under * (1 - text.a);
          const bg = serializeHex(back);
          const fg = serializeHex({ r: mix(text.r, back.r), g: mix(text.g, back.g), b: mix(text.b, back.b), a: 1 });
          if (!fg || !bg || fg === bg) return null;
          const large = extra.fontSize === undefined ? undefined : isLargeScale(extra.fontSize, extra.fontWeight ?? 400);
          const graded = gradeContrast(fg, bg, large);
          return graded && { fg, bg, ...graded, ...extra };
        }

        wcag = await extractWcagPairs(page, (texts) => { ungraded = texts; });

        // Deduplicate and score interactive state pairs
        const seenState = new Set();
        for (const { fg, bg, state, tag, fontSize, fontWeight } of interactiveStatePairs) {
          const key = `${state}/${fg}/${bg}`;
          if (seenState.has(key)) continue;
          seenState.add(key);
          const pair = calcPair(fg, bg, { state, tag, source: 'state', fontSize, fontWeight });
          if (pair) wcag.push(pair);
        }

        spinner.stop();
        const staticPassing = wcag.filter(p => !p.source && passesAA(p)).length;
        const staticTotal = wcag.filter(p => !p.source).length;
        const statesFailing = wcag.filter(p => p.source === 'state' && !passesAA(p)).length;
        log(color.success(`  ✓ WCAG: ${staticPassing}/${staticTotal} pairs pass AA`) +
          (statesFailing ? color.warning(` · ${statesFailing} state pair(s) fail`) : '') +
          (ungraded ? color.warning(` · ${count(ungraded, 'text')} on a picture or wide gradient not graded`) : ''));
      } catch (err) {
        spinner.stop();
        extractorErrors.push({ stage: 'wcag', reason: err instanceof Error ? err.message : String(err) });
      }
    }

    const pageUrl = page.url();
    const discoveredLinks = options.discoverLinks
      ? await discoverLinks(page, pageUrl, options.discoverLinks).catch(() => [])
      : null;

    // Reveal pass (standard, on by default): open click-toggle menus (megamenus,
    // dropdowns) and advance carousels so their hidden content becomes visible,
    // then re-scan. extractColors skips display:none/hidden/zero-size elements, so
    // the colours of closed panels and off-screen slides are invisible to the
    // static scan. Click-toggle menus stay open without a pointer, so a single
    // re-scan captures the whole batch. Pure CSS :hover megamenus close when the
    // pointer leaves and are out of scope here. Set options.reveal=false (CLI:
    // DEMBRANDT_DISABLE_REVEAL) to skip, e.g. for deterministic QA baselines.
    if (options.reveal !== false) {
      try {
      spinner.start("Revealing hidden content (menus, carousels)...");
      const samePage = await stayOnPage(page);
      // Defensive: runs on hostile third-party DOM. A click can navigate and
      // destroy the execution context, so the whole evaluate is Node-side
      // guarded and we never click real navigation anchors.
      const opened = await page.evaluate(async (selector) => {
        const isVisible = (el: Element): boolean => {
          const h = el as HTMLElement;
          const r = h.getBoundingClientRect();
          const s = getComputedStyle(h);
          return r.width > 0 && r.height > 0 && s.display !== "none" && s.visibility !== "hidden";
        };
        // Mirror of isSafeMenuTrigger (lib/extractors/menu-triggers.ts) — kept
        // inline because page.evaluate runs in an isolated browser realm and
        // cannot import. Any element with a real (non-fragment) href navigates
        // on click and would destroy this execution context.
        const isSafe = (el: Element): boolean => {
          const href = el.getAttribute("href");
          const isFragment = !href || href === "#" || href.startsWith("#");
          if (!isFragment) return false;
          if (el.tagName.toLowerCase() === "a" && href && href !== "#" && !href.startsWith("#")) return false;
          return true;
        };
        let triggers: Element[];
        try {
          triggers = Array.from(document.querySelectorAll(selector)).filter((el) => isVisible(el) && isSafe(el));
        } catch {
          return 0; // malformed selector or hostile DOM — never throw out of evaluate
        }
        let count = 0;
        for (const el of triggers.slice(0, 30)) {
          try {
            const before = location.href;
            (el as HTMLElement).click();
            if (location.href !== before) break; // navigated — stop, context may die
            count++;
          } catch {}
        }
        return count;
      }, MENU_TRIGGER_SELECTOR).catch(() => 0);

      // Advance carousels so lazily-rendered / off-screen slides mount, then the
      // single re-scan below captures their colours. Node-side loop with a short
      // wait per round handles transition locks (Swiper ignores clicks mid-slide)
      // and lazy rendering. Fully guarded: never throws, stops as soon as a round
      // advances nothing.
      let carouselAdvances = 0;
      try {
        for (let round = 0; round < 3; round++) {
          const advanced = await page.evaluate((sel) => {
            let n = 0;
            try {
              const ctrls = Array.from(document.querySelectorAll(sel)).slice(0, 12);
              for (const c of ctrls) {
                const el = c as HTMLElement;
                const r = el.getBoundingClientRect();
                if (r.width > 0 && r.height > 0 && typeof el.click === "function") { el.click(); n++; }
              }
            } catch { return 0; }
            return n;
          }, CAROUSEL_NEXT_SELECTOR).catch(() => 0);
          carouselAdvances += advanced;
          if (!advanced) break;
          await page.waitForTimeout(250 * timeoutMultiplier);
        }
      } catch {}

      // Let panels / slides render / animate in before scanning.
      await page.waitForTimeout(400 * timeoutMultiplier);

      const menuColors = await extractColors(page);
      if (!await samePage()) throw new Error('a click left the page');
      const mergedPalette = [...colors.palette];
      menuColors.palette.forEach((menuColor) => {
        const isDuplicate = mergedPalette.some((c) => c.normalized === menuColor.normalized);
        // Demote to medium — revealed-panel colours are weaker brand signal than
        // the static above-the-fold scan, but stronger than hover state colours.
        if (!isDuplicate) mergedPalette.push({ ...menuColor, confidence: "medium", source: "menu" });
      });
      const added = mergedPalette.length - colors.palette.length;
      colors.palette = mergedPalette;

      spinner.stop();
      log(opened > 0 || carouselAdvances > 0
        ? color.success(`  ✓ Reveal: ${count(opened, 'menu')} opened, ${count(carouselAdvances, 'carousel advance')}, +${count(added, 'color')}`)
        : color.info(`  i Reveal: no click-toggle menus or carousels found`));
      } catch (e) { spinner.stop(); degraded.push('reveal'); log(color.warning('  ! Reveal: failed (continuing)')); }
    }

    if (options.wcag) bindContrastToPalette(colors.palette, wcag);

    spinner.stop();
    console.log();
    log(color.success.bold("✓ Brand extraction complete!"));

    if (timeouts.length > 0) {
      console.log(color.warning(`! ${timeouts.length} timeout(s) even at slow-tier waits: ${timeouts.join(', ')} — extraction may be incomplete`));
    }

    // Self-hosted font files, deduped and sorted. fontRequests is a Set filled
    // in network-arrival order, which varies run-to-run; sorting keeps the
    // extraction deterministic so the drift gate doesn't report phantom changes.
    const fontFiles = [...new Set(
      [...fontRequests].map(u => u.split('/').pop().split('?')[0])
    )].sort();

    const result: any = {
      url: pageUrl,
      extractedAt: new Date().toISOString(),
      meta: {
        snapshotId: randomUUID(),
        httpStatus: lastNavigationStatus,
        ...(errorPage && { errorPage }),
        dembrandtVersion: options._version || null,
        schemaVersion: SCHEMA_VERSION,
        viewport: { width: screenW, height: screenH },
        context: describeContext(contextOptions),
        fontsReady,
        ...(pendingFonts.length ? { pendingFonts } : {}),
        // top-level `url` is post-redirect; this is what was passed in.
        requestedUrl: url,
        contentLength: lastContentLength,
        ...(timeouts.length ? { timeouts } : {}),
        readiness,
        ...(sessionWarnings.length ? { sessionWarnings } : {}),
        flags: {
          ...(options.stealth && { stealth: true }),
          ...(options.darkMode && { darkMode: true }),
          ...(options.mobile && { mobile: true }),
          ...(options.slow && { slow: true }),
          ...(options.browser && options.browser !== 'chromium' && { browser: options.browser }),
          ...(options.userAgent && { userAgent: options.userAgent }),
          ...(options.locale && { locale: options.locale }),
          ...(options.timezoneId && { timezone: options.timezoneId }),
          ...(options.acceptLanguage && { acceptLanguage: options.acceptLanguage }),
          ...(options.screenSize && { screenSize: options.screenSize }),
          ...((options.cookieFile || options.storageState || options.cookie || (options.sessionCookies?.length ?? 0) > 0) && { session: true }),
          ...((options.basicAuth || options.httpCredentials) && { basicAuth: true }),
          ...(options.login && { login: true }),
        },
      },
      siteName,
      logo,
      logoInstances,
      favicons,
      ...(manifest ? { manifest } : {}),
      colors,
      typography: {
        ...typography,
        sources: {
          ...typography.sources,
          // Sort: fontRequests is filled in network-arrival order, which differs
          // run-to-run and otherwise surfaces as phantom drift.
          selfHostedFonts: fontFiles,
        }
      },
      spacing,
      borderRadius,
      borders,
      shadows,
      gradients,
      motion,
      components: { buttons, inputs, links, badges, cards, navigation, sections, ...controls },
      breakpoints,
      iconSystem,
      frameworks,
      ...(options.wcag ? { wcag } : {}),
      ...(ungraded ? { wcagUngraded: ungraded } : {}),
      ...(options.voice ? { voice: voiceResult.voice, ...(voiceResult.voiceSkipped ? { voiceSkipped: voiceResult.voiceSkipped } : {}) } : {}),
    };

    let isCanvasOnly = false;
    try {
      isCanvasOnly = await page.evaluate(() => {
        const canvases = document.querySelectorAll("canvas");
        const hasRealContent = document.body.textContent.trim().length > 200;
        const hasManyCanvases = canvases.length > 3;
        const hasWebGL = Array.from(canvases).some((c) => {
          const ctx = c.getContext("webgl") || c.getContext("webgl2");
          return !!ctx;
        });
        return hasManyCanvases && hasWebGL && !hasRealContent;
      });
    } catch { isCanvasOnly = false; }

    if (isCanvasOnly) {
      result.note = "This website uses canvas/WebGL rendering. Design system cannot be extracted from DOM.";
      result.isCanvasOnly = true;
    }

    // Internal, opt-in: raw :root tokens + interactive-state styles → sidecar.
    if (options.teach) {
      try { (result as any)._teach = await extractTeach(page); }
      catch { (result as any)._teach = null; }
    }
    if (domRead) {
      const { snapshotId, dembrandtVersion, viewport } = result.meta;
      try { attachDom(result, toDomYaml(domRead, { snapshotId, dembrandtVersion, viewport })); }
      catch (err) { extractorErrors.push({ stage: 'dom', reason: err instanceof Error ? err.message : String(err) }); }
    }

    if (options.includeRawColors) {
      result.colors.rawColors = colors._raw || [];
    }
    // Internal scratch set; `rawColors` above is its published form.
    delete (result.colors as { _raw?: unknown })._raw;

    if (discoveredLinks) result._discoveredLinks = discoveredLinks;
    if (degraded.length) result.meta.degraded = degraded;
    if (extractorErrors.length) result.meta.errors = extractorErrors;

    return result;
  } catch (error) {
    setFailedNavigation(error, failedUrl());
    spinner.fail("Extraction failed");
    console.error(`  ↳ Error during extraction: ${error.message}`);
    console.error(`  ↳ URL: ${url}`);
    console.error(`  ↳ Stage: ${spinner.text || "unknown"}`);
    throw error;
  } finally {
    // We opened the context, we close it. Otherwise crawls accumulate one
    // context per page, and on CDP-connected shared browsers (browser.close()
    // only disconnects) every extraction leaks a context permanently.
    await context.close().catch(() => {});
  }
}
