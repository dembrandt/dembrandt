import type { CoverageSummary, TokenScope } from './coverage.js';
import type { ConformanceReport } from './token-conformance.js';
import type { ContextDescription } from './extractors/context-config.js';
import type { ReadinessPhase } from './readiness.js';
import type { Themes } from './formatters/shadcn.js';
/**
 * Shared types for dembrandt extraction output and CLI options.
 * These were JSDoc @typedefs; promoted to real exported interfaces so the rest
 * of the (now TypeScript) codebase can import and use them.
 */

export type Confidence = 'high' | 'medium' | 'low';

export interface PaletteColor {
  /** Pages of a crawl that carry this value, and what that share of the crawl makes it. */
  pageCount?: number;
  scope?: TokenScope;
  /** Original color string */
  color: string;
  /** Hex color (#rrggbb) */
  normalized: string;
  /** Number of occurrences */
  count: number;
  /** Semantic relevance score */
  score?: number;
  /** CSS class/id sources */
  sources?: string[];
  confidence: Confidence;
  /** Declared as a :root custom property, i.e. carries author provenance */
  isToken?: boolean;
  /** Names of the declared custom properties that carry this exact colour */
  tokens?: string[];
  /** 'surface' | 'neutral' | 'accent', derived from saturation and confidence */
  role?: string;
  /** Best-contrast foreground for this colour */
  onColor?: string;
  /** Derived interactive-state variant, always toward better contrast */
  hover?: string;
  /** Set to 'primary' when this is an alpha/lightness variant of the primary */
  variantOf?: string | null;
  /** Precomputed notations of `normalized`; see convertColor() */
  lch?: string;
  oklch?: string;
  /**
   * WCAG contrast pairs this candidate was actually seen against on the page
   * (from `wcag`, when --wcag is on). Sorted by ratio descending, deduped by
   * the other colour. Absent when --wcag is off or this colour was in no pair.
   */
  contrastAgainst?: { bg: string; ratio: number; aa: boolean }[];
}

/**
 * A declared CSS custom property. `value` is the author's string verbatim, which
 * is the only surviving provenance of the authored notation; the rest are
 * computed from it so consumers never have to parse modern colour functions.
 */
export interface CssVariable {
  value: string;
  hex?: string;
  lch?: string;
  oklch?: string;
  /** Where the value was read: `body` only when body overrides or adds to :root. */
  scope?: 'root' | 'body';
}

export interface SemanticEvidence {
  decision: 'elected' | 'refused';
  rule: string | null;
  reason: string;
  /** Custom properties that declare the elected colour. */
  tokens: string[];
  alternates: { color: string; count: number; sources: string[] }[];
}

export interface DetectedColor {
  color: string;
  normalized: string;
  count: number;
  usageFrac: number;
  areaFrac: number;
  confidence: 'high' | 'medium' | 'low';
  sources: string[];
  isToken: boolean;
}

/**
 * One colour on one kind of paint, counted over the page. The measurement
 * layer: palette and semantic are interpretations of it. `slot` is the
 * nearest enclosing landmark; `state` stays null until interaction
 * classification lands.
 */
export interface ColorOccurrence {
  hex: string;
  paints: 'fill' | 'text' | 'border';
  slot: string | null;
  count: number;
  /** Summed element box area for fills, 0 for text and borders. */
  area: number;
  /** The first declared custom property carrying this exact colour. */
  cssVar: string | null;
  state: string | null;
}

export interface Colors {
  palette: PaletteColor[];
  /** e.g. { primary: '#hex' } */
  semantic: Record<string, string>;
  /** How each semantic role was decided; a refused role is recorded, not absent. */
  semanticEvidence?: Record<string, SemanticEvidence>;
  /**
   * Every colour painted on a DOM element, no frequency threshold, no perceptual
   * merge. Logo, manifest and gradient colours join `palette` after this scan
   * and are not in it.
   */
  detected?: DetectedColor[];
  occurrences?: ColorOccurrence[];
  /**
   * Every declared colour custom property on :root and body, framework and
   * status noise removed. Older extractions carry a bare colour string; current
   * ones carry a CssVariable object, so consumers must handle both.
   */
  cssVariables: Record<string, string | CssVariable>;
  /** Pre-filter colour set, published only under --raw-colors. */
  rawColors?: PaletteColor[];
  /** Internal scratch set behind `rawColors`. Never persisted. */
  _raw?: PaletteColor[];
}

export interface TypographyStyle {
  /** Pages of a crawl that carry this value, and what that share of the crawl makes it. */
  pageCount?: number;
  scope?: TokenScope;
  /** 'heading-1' | 'body' | 'button' | 'caption' | 'display' | 'link' */
  context: string;
  family: string;
  fallbacks?: string[];
  size: string;
  weight: string | number;
  lineHeight?: string;
  letterSpacing?: string;
  textTransform?: string;
  isVariable?: boolean;
  isFluid?: boolean;
  /** How many elements on the page render this exact style. */
  count?: number;
}

/** A variable-font axis (e.g. "wght") with the value range seen across the page. */
export interface VariableFontAxis {
  axis: string;
  min: number;
  max: number;
  count: number;
}

export interface Typography {
  styles: TypographyStyle[];
  sources: {
    googleFonts?: string[];
    adobeFonts?: string[] | boolean;
    variableFonts?: string[];
    customFonts?: string[];
    selfHostedFonts?: string[];
    fontDisplay?: string;
    /** Variable-font axes actually exercised via font-variation-settings. */
    variableAxes?: VariableFontAxis[];
    /** OpenType features actively enabled via font-feature-settings (e.g. ss01, calt). */
    openTypeFeatures?: string[];
    /** Resolved font asset/stylesheet URLs discovered during extraction. */
    urls?: string[];
    /** Families dropped by the usage floor, usually third-party embed faces. */
    filteredFamilies?: string[];
  };
}

export interface SpacingValue {
  /** Pages of a crawl that carry this value, and what that share of the crawl makes it. */
  pageCount?: number;
  scope?: TokenScope;
  /**
   * Numeric pixels for math and diffing. Raw extraction emits the "16px" string;
   * normalizeExtraction() coerces it to a number. Read `display` for rendering.
   */
  px: number | string;
  /** Guaranteed formatted value for display, e.g. "16px". Survives normalize. */
  display: string;
  rem?: string;
  count?: number;
  /** Numeric pixels as emitted by the extractor; mirror of px once normalized. */
  numericValue?: number;
}

export interface Spacing {
  /** 'base-4' | 'base-8' | 'fibonacci' | 'custom' */
  scaleType: string;
  commonValues: SpacingValue[];
}

export interface TokenValue {
  /** Pages of a crawl that carry this value, and what that share of the crawl makes it. */
  pageCount?: number;
  scope?: TokenScope;
  value: string;
  count: number;
  confidence: Confidence;
}

export interface BorderRadius {
  values: TokenValue[];
}

export interface BorderCombination {
  /** Pages of a crawl that carry this value, and what that share of the crawl makes it. */
  pageCount?: number;
  scope?: TokenScope;
  width: string;
  style: string;
  color: string;
  count?: number;
  confidence?: Confidence;
}

export interface Borders {
  widths?: TokenValue[];
  styles?: TokenValue[];
  colors?: TokenValue[];
  combinations?: BorderCombination[];
}

export interface Shadow {
  /** Pages of a crawl that carry this value, and what that share of the crawl makes it. */
  pageCount?: number;
  scope?: TokenScope;
  shadow: string;
  count: number;
  confidence: Confidence;
}

export interface Gradient {
  gradient: string;
  type:
    | 'linear'
    | 'radial'
    | 'conic'
    | 'linear-repeating'
    | 'radial-repeating'
    | 'conic-repeating';
  stopColors: string[];
  count: number;
}

/** Computed CSS for one interaction state (rest/hover/active/focus). */
export interface CssState {
  backgroundColor?: string;
  /** A visible gradient fill. backgroundColor is usually transparent when this is set. */
  backgroundImage?: string;
  color?: string;
  borderRadius?: string;
  padding?: string;
  border?: string;
  boxShadow?: string;
  textDecoration?: string;
  [key: string]: string | undefined;
}

import type { ControlBox } from './extractors/control-box.js';
export type { ControlBox };

/** What the component changes in a state. Null: nothing, or for `active` the same as `hover`. Absent: not measured. */
export interface MeasuredStates {
  hover?: CssState | null;
  focus?: CssState | null;
  active?: CssState | null;
}

export interface ButtonStyle {
  states: { default: CssState } & MeasuredStates;
  /** True when the look was found on disabled controls only. */
  disabled?: boolean;
  /** True when the look is on the first screen, where the header and the hero are. */
  aboveFold?: boolean;
  text?: string;
  fontWeight?: string;
  fontSize?: string;
  /** Rendered geometry (1.20+): the fields the control-height rule reads. */
  box?: ControlBox;
  classes?: string;
}

export interface LinkStyle {
  states: { default: CssState } & MeasuredStates;
  fontWeight?: string;
}

export interface InputStyle {
  /** The input's type attribute, or its tag when it has none. */
  specificType?: string;
  types?: string[];
  type?: string;
  border?: string;
  borderRadius?: string;
  padding?: string;
  /** Null for a multi-line control (1.20+). */
  box?: ControlBox | null;
  states?: { default?: CssState } & MeasuredStates;
  disabled?: boolean;
}

export interface BadgeStyle {
  states?: MeasuredStates;
  backgroundColor?: string;
  color?: string;
  borderRadius?: string;
  padding?: string;
  fontSize?: string;
  isRounded?: boolean;
  styleType?: string;
}

export interface TextLook {
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  color: string;
}

export interface CardStyle {
  /** Cards on the page with this look. */
  count: number;
  /** The title of the first one. */
  text: string;
  states: { default: CssState & { borderRadius?: string; padding?: string } } & MeasuredStates;
  box: { width: number; height: number };
  /** Cards side by side in the first row, at the measured viewport. */
  columns: number;
  gap: string | null;
  title: TextLook | null;
  body: TextLook | null;
  hasImage: boolean;
  isLink: boolean;
}

export interface NavigationStyle {
  region: 'header' | 'sidebar' | 'footer';
  box: { width: number; height: number };
  backgroundColor: string | null;
  /** What is painted over the color: the gradient, or "image". */
  backgroundImage?: string;
  border: string | null;
  boxShadow: string | null;
  position: string;
  blur: boolean;
  /** The bars a header is made of, from the top of the page down, when there is more than one. 1.42+ */
  rows?: { backgroundColor: string; height: number }[];
  links: number;
  gap: string | null;
  /** The most common link in it. */
  states: { default: Partial<TextLook> & { padding?: string } } & MeasuredStates;
  /** The link of the open page, when the site marks it. */
  current: (TextLook & { backgroundColor: string | null; border: string | null }) | null;
}

/** A full-width band of the page, in the order they come. */
export interface SectionStyle {
  /** Its heading. */
  text: string;
  /** True for the one that holds the main heading. */
  hero: boolean;
  box: { width: number; height: number };
  backgroundColor: string | null;
  /** The gradient, or "image". */
  backgroundImage?: string;
  /** Empty space between the edge of the section and its content, null when nothing was found in it. */
  space: { top: number; bottom: number } | null;
  /** From the leftmost to the rightmost content, at the measured viewport. */
  content: { width: number } | null;
  heading: TextLook | null;
}

export interface IconButtonStyle {
  count: number;
  /** The accessible name of the first one. */
  text: string;
  states: { default: CssState } & MeasuredStates;
  box: { width: number; height: number };
  icon: { width: number; height: number };
}

export interface TabsStyle {
  /** Tab lists on the page with this look. */
  count: number;
  /** Tabs in the first one. */
  tabs: number;
  text: string;
  box: { width: number; height: number };
  gap: string | null;
  /** The bar the tabs sit on. */
  backgroundColor: string | null;
  border: string | null;
  /** A tab that is not selected. */
  states: { default: CssState } & MeasuredStates;
  selected: CssState | null;
}

export interface AccordionStyle {
  /** Rows with this look. */
  count: number;
  text: string;
  box: { width: number; height: number };
  /** The line between the rows. */
  border: string | null;
  states: { default: CssState } & MeasuredStates;
}

export interface Components {
  buttons: ButtonStyle[];
  inputs: { text?: InputStyle[] } | InputStyle[];
  links: LinkStyle[];
  badges: { all?: BadgeStyle[]; byVariant?: Record<string, BadgeStyle[]> } | BadgeStyle[];
  /** 1.40+ */
  cards?: CardStyle[];
  /** 1.40+ */
  navigation?: NavigationStyle[];
  /** 1.47+ */
  sections?: SectionStyle[];
  /** 1.47+ */
  iconButtons?: IconButtonStyle[];
  /** 1.47+ */
  tabs?: TabsStyle[];
  /** 1.47+ */
  accordions?: AccordionStyle[];
}

export interface Breakpoint {
  px: number | string;
  /** Media rules that switch at this width. */
  count?: number;
}

export interface IconSystem {
  name: string;
  type: string;
  sizes?: string[];
  version?: string;
}

export type TechCategory =
  | 'js-framework'
  | 'meta-framework'
  | 'js-library'
  | 'css-framework'
  | 'ui-library'
  | 'css-in-js'
  | 'web-components'
  | 'site-builder'
  | 'icon-set';

export interface Framework {
  name: string;
  confidence: Confidence;
  evidence?: string;
  category?: TechCategory;
  /** As precise as the evidence allows: "5", "5.3" or "5.3.3". */
  version?: string;
  /** Share of the page's elements under this framework's mount points, 0 to 1. Absent when it has none. */
  coverage?: number;
}

export interface Logo {
  source: 'img' | 'svg' | 'css-background';
  url: string;
  width?: number;
  height?: number;
  alt?: string;
  inline?: boolean;
  color?: string | null;
  ariaLabel?: string | null;
  markup?: string | null;
  dataUri?: string | null;
  svgColors?: string[];
  safeZone?: { top: number; right: number; bottom: number; left: number };
  background?: string | null;
}

export interface Favicon {
  type: string;
  url: string;
  sizes: string | null;
  /** Bytes inlined at extraction time so exports do not hotlink the source. */
  dataUri?: string | null;
}

/** PWA web app manifest fields consumed during extraction (theme/name seeding). */
export interface WebManifest {
  name?: string;
  shortName?: string;
  themeColor?: string;
  backgroundColor?: string;
}

/** A same-origin link found during crawl discovery, scored by DOM location. */
export interface DiscoveredLink {
  href: string;
  pathname: string;
  locationScore: number;
}

export interface MotionDuration {
  value: string;
  ms: number;
  count?: number;
}

export interface MotionEasing {
  value: string;
  count: number;
  type?: string;
}

export interface MotionAnimation {
  name?: string;
  value?: string;
  count?: number;
  contexts?: string[];
}

/** Per-semantic-context motion profile (nav, button, hero, ...). */
export interface MotionContext {
  count: number;
  durations: string[];
  easingType?: string;
  props: string[];
}

/** Observed style change between rest and an interactive state. */
export interface MotionDelta {
  tag: string;
  text: string;
  pattern: string;
  delta: unknown;
}

export interface Motion {
  durations: MotionDuration[];
  easings: MotionEasing[];
  animations: MotionAnimation[];
  contexts?: Record<string, MotionContext>;
  interactiveDeltas?: MotionDelta[];
}

export interface WcagPair {
  fg: string;
  bg: string;
  ratio: number;
  /** @deprecated Removed in SCHEMA_VERSION 2.0.0. Fixed 4.5:1 test, ignores text size. Read passAA. */
  aa: boolean;
  /** @deprecated Removed in SCHEMA_VERSION 2.0.0. Fixed 3:1 test, says nothing about text size. */
  aaLarge: boolean;
  /** @deprecated Removed in SCHEMA_VERSION 2.0.0. Fixed 7:1 test, ignores text size. Read passAAA. */
  aaa: boolean;
  count?: number;
  state?: string;
  tag?: string;
  source?: string;
  /** Observed text size of the smallest occurrence, in CSS px. */
  fontSize?: number;
  fontWeight?: number;
  /** WCAG 1.4.3 large scale: >= 18pt, or >= 14pt bold. */
  large?: boolean;
  /** Threshold 1.4.3 actually applies to this pair: 3 when large, else 4.5. */
  requiredAA?: number;
  passAA?: boolean;
  passAAA?: boolean;
}

/** Metadata block on the native extraction output. */
export interface ExtractionMeta {
  /**
   * Unique id of this snapshot, stamped at extraction time. The canonical key
   * for consumers: extractedAt and storage timestamps drift by seconds, so
   * anything pinning or deduping snapshots must use this, not a time.
   */
  snapshotId?: string;
  /**
   * HTTP status of the page.goto() navigation response. Null when Playwright
   * returns no response (e.g. same-document navigation). A bot wall or WAF
   * error page still yields a syntactically valid extraction, so this is
   * consumers' only signal to distinguish a genuine brand from an error page.
   */
  httpStatus?: number | null;
  /** Present when the status, the title or the main heading says this is an error page, also when it answered 200. */
  errorPage?: true;
  /** Provenance: the CLI release that produced this. Doubles as source.cliVersion. */
  dembrandtVersion?: string | null;
  /**
   * Output contract version. Required: the current producer always stamps it.
   * Consumers key migrations off this (absent in a persisted blob = pre-1.0) and
   * must NOT shape-sniff. Bumps on breaking shape changes.
   */
  schemaVersion: string;
  flags?: Record<string, unknown>;
  /**
   * Viewport the extraction ran at. Layout-dependent tokens (typography,
   * spacing, visible components) vary by width, so comparing extracts taken at
   * different widths produces false drift; the drift engine warns on mismatch.
   */
  viewport?: { width: number; height: number };
  /**
   * The browser context the main pass was measured under. The --dark-mode and
   * --mobile passes are extra passes recorded in flags, not here.
   */
  context?: ContextDescription;
  /**
   * False when web fonts had not finished loading when styles were read:
   * typography families may be OS fallbacks, and family drift against this
   * snapshot is suspect. Consumers must not have to infer this from generic
   * family names.
   */
  fontsReady?: boolean;
  /** Font families still pending when fontsReady is false. */
  pendingFonts?: string[];
  /**
   * Categories that extracted incompletely. Engine rule: do NOT flag drift from a
   * degraded category (it failed extraction, the brand did not change) — surface
   * it in the UI instead.
   */
  degraded?: string[];
  /**
   * Scoped failures of individual extractors. Each parallel extractor is fault
   * isolated: when one throws it records { stage, reason } here and falls back to
   * an empty value, so a single broken extractor never aborts the whole run.
   */
  errors?: ExtractorError[];
  /**
   * The URL as passed on the command line or to the tool, before redirect
   * resolution. Differs from the top-level `url` whenever the site redirected.
   */
  requestedUrl?: string;
  /** Extracted page text length. Low values point at a thin or bot-wall page. */
  contentLength?: number;
  /** Names of waits that timed out during extraction, present only when at least one did. */
  timeouts?: string[];
  /** How each readiness wait ended: network idle, fonts loaded, DOM quiet, the cap reached or an error. A merged crawl keeps the first page's. */
  readiness?: { hydration?: ReadinessPhase; stabilization?: ReadinessPhase };
  /**
   * Present when `--crawl`, `--sitemap` or explicit paths were used to merge
   * more than one page into this result.
   */
  crawl?: {
    technique: 'explicit-paths' | 'sitemap' | 'auto';
    /** How many pages were asked for, or null when the request had no fixed count. */
    pagesRequested: number | null;
    /** How many pages actually made it into the merged result. */
    pagesFound: number;
    /** Which pages, in merge order — the landed URLs, not the requested ones. */
    pages?: string[];
  };
  /**
   * Human-readable notes on pages robots.txt disallowed but the run still
   * touched or skipped. The check is advisory: it never blocks extraction,
   * so this is the only record of what it flagged.
   */
  robotsWarnings?: string[];
  /** A saved session that had lapsed or was sent back to sign in. */
  sessionWarnings?: string[];
}

/** A single fault-isolated extractor failure. */
export interface ExtractorError {
  /** Extractor name, e.g. 'colors', 'typography'. */
  stage: string;
  /** Failure message (err.message, or the stringified throw value). */
  reason: string;
}

export interface BrandingResult {
  url: string;
  /** ISO 8601 timestamp */
  extractedAt: string;
  meta?: ExtractionMeta;
  siteName?: string | null;
  logo?: Logo | null;
  logoInstances?: Logo[];
  favicons?: Favicon[];
  manifest?: WebManifest;
  colors: Colors;
  typography: Typography;
  spacing: Spacing;
  borderRadius: BorderRadius;
  borders: Borders;
  shadows: Shadow[];
  gradients?: Gradient[];
  motion?: Motion;
  components: Components;
  breakpoints: Breakpoint[];
  iconSystem: IconSystem[];
  frameworks: Framework[];
  /** Only with --dark-mode. No `dark` when the page looks the same in both. 1.52+ */
  themes?: Themes;
  wcag?: WcagPair[];
  /** Texts on a picture or a wide gradient, which have no single background to grade against. 1.40+ */
  wcagUngraded?: number;
  /** Null rather than partial when the page yields too little text to measure. */
  voice?: Voice | null;
  voiceSkipped?: VoiceSkipReason;
  /**
   * Per-page results in a multi-page run. Voice sits here rather than being
   * merged: the variation between pages is the finding, not noise to average.
   */
  /** Site-wide agreement across a crawl; absent for a single page. */
  coverage?: CoverageSummary;
  /** Rendered values checked against a token file (--tokens); absent otherwise. */
  tokenConformance?: ConformanceReport;
  pages?: {
    url: string;
    extractedAt?: string;
    rawColors?: PaletteColor[];
    voice?: Voice | null;
    voiceSkipped?: VoiceSkipReason;
  }[];
  /**
   * CLI-emitted note about the extraction itself (e.g. canvas-only sites). This is
   * NOT a user annotation — a user note belongs in the storage envelope around the
   * payload, never on the pristine BrandingResult, or it mutates the payload.
   */
  note?: string;
  isCanvasOnly?: boolean;
  /** Internal/transient fields used during crawl + merge. Never persist; see stripTransient(). */
  _discoveredLinks?: string[];
  _extractedUrls?: string[];
  _pageResults?: BrandingResult[];
}

/**
 * Storage envelope around a pristine BrandingResult payload. Identity, time, and
 * user-facing annotations live HERE, never on the payload — putting them on the
 * payload would mutate the immutable extraction and break drift comparison.
 *
 * This type is reserved for the storage/UI layer (dembrandt-next, drift). The CLI
 * does not produce it; it is defined in core so every consumer agrees on one
 * envelope shape instead of forking it. Build the notes/labels feature against
 * `note`/`label` here — not against BrandingResult.note (which is CLI metadata).
 */
export interface Snapshot {
  id: string;
  /** Which tracked surface (page/route/brand) this capture belongs to. */
  surfaceId: string;
  /** Owns identity + time, separate from payload.extractedAt. */
  capturedAt: string;
  /** The untouched extraction. */
  payload: BrandingResult;
  /** Optional human label for the capture. */
  label?: string;
  /** The customer's own note about this capture. NOT payload.note. */
  note?: string;
}

/**
 * Minimal spinner contract extractBranding() needs. A real ora `Ora` satisfies
 * it structurally, as does the MCP null-spinner stub — so we don't pull ora's
 * full type just to accept a progress reporter.
 */
export interface Spinner {
  text?: string;
  start(text?: string): Spinner;
  stop(): Spinner;
  succeed(text?: string): Spinner;
  fail(text?: string): Spinner;
  warn(text?: string): Spinner;
  info(text?: string): Spinner;
}

/**
 * Role-labelled page copy plus deterministic metrics over it. Consumers read
 * `fragments` + `metrics`; the CLI itself does not interpret them.
 */

/** Where a piece of copy sits on the page. */
export type VoiceRole =
  | 'meta-title'
  | 'meta-description'
  | 'hero-h1'
  | 'hero-body'
  | 'cta'
  | 'nav-label'
  | 'section-h2'
  | 'section-body-lede'
  | 'value-prop'
  | 'claim'
  | 'social-proof'
  | 'differentiator'
  | 'form-label'
  | 'form-placeholder'
  | 'error-404-h1'
  | 'error-404-body'
  | 'footer-legal';

export interface VoiceFragment {
  role: VoiceRole;
  /** Normalized copy: trimmed, whitespace collapsed. Never truncated mid-word. */
  text: string;
  /** Document order within the role, 0-based. */
  order: number;
  /** Debug provenance for the source element. Only emitted with `debug`. */
  selectorHint?: string;
  /** Which page this fragment was read from. Only set on a merged multi-page
   *  voice corpus (`voiceAllPages`); a single-page `Voice` has no need for it. */
  page?: string;
}

/** Coarse page classification. Sets the word budget and role weights only. */
export type VoicePageType = 'landing' | 'product' | 'docs' | 'contact' | 'news' | 'other';

/** Why voice extraction produced nothing. Emitted instead of a partial object. */
export type VoiceSkipReason = 'below-word-floor' | 'no-text' | 'probe-failed' | 'error';

export interface PronounRatios {
  /** "we", "our", "us" */
  first: number;
  /** "you", "your" */
  second: number;
  /** "they", "customers", "clients" */
  third: number;
}

/**
 * Derived from sentence and punctuation structure, not from word lists. Valid
 * for any language that separates words with whitespace.
 */
export interface VoiceStructuralMetrics {
  wordCount: number;
  sentenceCount: number;
  meanSentenceLength: number;
  /** Sample standard deviation of sentence length. */
  sentenceLengthStdev: number;
  exclamationRatio: number;
  questionRatio: number;
  /** Words over three syllables, over all words. Latin-script approximation. */
  longWordRatio: number;
  avgSyllablesPerWord: number;
  /** Too few words for stable sentence statistics; treat stdev as indicative. */
  lowSample: boolean;
}

/**
 * Language-dependent signals. Null in full outside supported languages, since a
 * zero would read as measured rather than absent.
 */
export interface VoiceLexicalMetrics {
  /** Pronoun stance. A closed word class, so this is counted, not guessed. */
  personPronounRatio: PronounRatios;
  /** Flesch reading ease, or null when the formula does not model `lang`. */
  readability: number | null;
}

export interface VoiceMetrics {
  structural: VoiceStructuralMetrics;
  /** Null when `lang` is outside the supported lexicons. */
  lexical: VoiceLexicalMetrics | null;
  /** BCP 47 tag from html[lang], falling back to detection. */
  lang: string;
}

export interface Voice {
  fragments: VoiceFragment[];
  metrics: VoiceMetrics;
  pageType: VoicePageType;
  /** Total word count fell under WORD_FLOOR: metrics are computed but noisy. */
  belowWordFloor?: boolean;
}

/** CLI / programmatic options accepted by extractBranding(). */
export interface ExtractOptions {
  slow?: boolean;
  darkMode?: boolean;
  mobile?: boolean;
  /** Reveal hidden content (open click-toggle menus/dropdowns, advance carousels)
   *  and re-scan for colors. Standard behaviour, on by default; set false to skip
   *  (used for deterministic QA baselines via the DEMBRANDT_DISABLE_REVEAL env var). */
  reveal?: boolean;
  stealth?: boolean;
  wcag?: boolean;
  /** Collect page copy + voice metrics. Opt-in: costs one extra navigation. */
  voice?: boolean;
  keepAnimations?: boolean;
  verbose?: boolean;
  navigationTimeout?: number;
  screenshotPath?: string;
  discoverLinks?: number | null;
  includeRawColors?: boolean;
  userAgent?: string;
  locale?: string;
  timezoneId?: string;
  acceptLanguage?: string;
  screenSize?: string;
  cookie?: string;
  cookieFile?: string;
  basicAuth?: string;
  login?: boolean;
  saveStorageState?: string;
  httpCredentials?: { username: string; password: string };
  /** The URL the user asked for; credentials never leave its site. Set for pages reached from it. */
  authUrl?: string;
  storageState?: {
    cookies: Array<{
      name: string;
      value: string;
      url?: string;
      domain?: string;
      path?: string;
      expires?: number;
      httpOnly?: boolean;
      secure?: boolean;
      sameSite?: 'Strict' | 'Lax' | 'None';
    }>;
    origins: Array<{ origin: string; localStorage: Array<{ name: string; value: string }> }>;
  };
  sessionCookies?: Array<{
    name: string;
    value: string;
    url?: string;
    domain?: string;
    path?: string;
    expires?: number;
    httpOnly?: boolean;
    secure?: boolean;
    sameSite?: 'Strict' | 'Lax' | 'None';
  }>;
  /** One "Name: value" header, or several when the flag is repeated. */
  header?: string | string[];
  /** Internal: collect raw :root tokens + interactive-state styles to a sidecar. */
  teach?: boolean;
  /** Internal: write the rendered DOM as a nested YAML snapshot to a sidecar. */
  dom?: boolean;
  /** Injected CLI version, surfaced as meta.dembrandtVersion. */
  _version?: string;
  /** Engine used to launch the page, e.g. "chromium" (default) or "firefox". */
  browser?: string;
}
