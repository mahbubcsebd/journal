/** Tunable constants of the zone-reaction study. Distances are in ATR unless stated. */
export const REACTION_RULES = {
  /** first-tier reaction: price travels this far from the near edge */
  reactAtr: 1.0,
  /** second-tier reaction, reported separately */
  react2Atr: 2.0,
  /** a candle closing this far beyond the far edge kills the zone */
  failBufferAtr: 0.25,
  /** bars to wait for a reaction after a touch */
  horizonBars: 48,
  /** half-height of the band drawn around a single price level */
  levelBandAtr: 0.12,
  /** zones closer than this are merged into one cluster */
  clusterGapAtr: 0.25,
  /** a merged cluster may not grow taller than this, unless one member already is */
  maxClusterAtr: 2,
  /** fewer past touches than this and no percentage is shown */
  minSample: 30,
  /** pseudo-count pulling small samples toward the parent rate */
  shrinkK: 20,
  /** zones further than this from price are ignored */
  maxZoneDistanceAtr: 10,
  /** feature lifts are damped because features overlap */
  liftDamp: 0.5,
  /** analyse every N bars; touches are still checked on every bar */
  replayStep: 4,
  /** candles passed to analyze() per replay step */
  window: 500,
  /** completed days averaged into ADR */
  adrDays: 14,
  /** fewest completed days before ADR is trusted */
  minAdrDays: 5,
  /** share of events held back to test the model */
  testShare: 0.3,
  /** fewest test events before the model can count as validated */
  minTestTouches: 30,
  /** out-of-sample Brier gain needed to call the lifts useful */
  minBrierGain: 0.0005,
  /** the gain must also exceed this many standard errors of the paired difference */
  minGainZ: 2,
  /** rebuild the cached model when the newest candle is this much newer, seconds */
  staleSec: 86400,
} as const;

/** Bump when the study changes so cached models are rebuilt. */
export const MODEL_VERSION = 1;
