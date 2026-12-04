import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExplainPrompt, explainSetupWithGemini, formatExplainError, isExplainConfigured } from './aiExplain.js';
import type { Analysis } from './types.js';

function sampleAnalysis(withSetup: boolean): Analysis {
  return {
    symbol: 'XAUUSD',
    tf: 'M15',
    trend: 'bull',
    htf: 'H1',
    htfTrend: 'bull',
    atr: 6.4,
    lastClose: 2658.5,
    lastTime: 1794387300,
    swings: [],
    events: [],
    orderBlocks: [
      {
        id: 'ob-1',
        dir: 'bull',
        top: 2654,
        bottom: 2650,
        time: 1794380000,
        createdTime: 1794380500,
        origin: 'BOS',
        mitigated: false,
        factors: {
          displacement: true,
          fvg: true,
          sweep: false,
          goodLocation: true,
          fresh: true,
        },
        score: 5,
      },
    ],
    breakers: [],
    fvgs: [],
    liquidity: [],
    inducements: [],
    sweeps: [],
    range: {
      high: 2670,
      low: 2640,
      eq: 2655,
      fromTime: 1794370000,
    },
    ote: null,
    sessions: [],
    asia: null,
    judas: null,
    smt: null,
    levels: [],
    setup: withSetup
      ? {
          dir: 'bull',
          obId: 'ob-1',
          zoneTop: 2654,
          zoneBottom: 2650,
          entry: 2654,
          stop: 2648.5,
          target: 2670,
          targetKind: 'EQH',
          rr: 2.9,
          grade: 'A',
          checks: [
            { key: 'structure', ok: true },
            { key: 'htf', ok: true },
            { key: 'sweep', ok: false },
          ],
          tapped: false,
        }
      : null,
    setupNote: withSetup ? '' : 'no_zone',
  };
}

test('buildExplainPrompt embeds exact setup geometry and checks without mutating analysis', () => {
  const analysis = sampleAnalysis(true);
  const snap = JSON.stringify(analysis);
  const enPrompt = buildExplainPrompt({
    analysis,
    digits: 2,
    lang: 'en',
  });
  assert.match(enPrompt.systemInstruction, /English/);
  assert.match(enPrompt.contents, /XAUUSD \(M15\)/);
  assert.match(enPrompt.contents, /Entry=2654\.00, Stop=2648\.50, Target=2670\.00/);
  assert.match(enPrompt.contents, /Checks passed \(2\/3\): structure, htf/);
  assert.match(enPrompt.contents, /Checks failed: sweep/);
  assert.equal(JSON.stringify(analysis), snap);

  const bnPrompt = buildExplainPrompt({
    analysis: sampleAnalysis(false),
    digits: 2,
    lang: 'bn',
  });
  assert.match(bnPrompt.systemInstruction, /Bangla/);
  assert.match(bnPrompt.contents, /Active setup: none \(reason=no_zone\)/);
});

test('explainSetupWithGemini returns unconfigured cleanly without API key and calls generator when set', async () => {
  assert.equal(isExplainConfigured(''), false);
  assert.equal(isExplainConfigured('test-key'), true);

  let called = false;
  const unconfigured = await explainSetupWithGemini(
    { analysis: sampleAnalysis(true), digits: 2, lang: 'en' },
    {
      apiKey: '   ',
      now: () => 1000,
      generate: async () => {
        called = true;
        return 'should not run';
      },
    },
  );
  assert.equal(called, false);
  assert.deepEqual(unconfigured, {
    configured: false,
    lang: 'en',
    model: null,
    text: null,
    generatedAt: 1000,
  });

  const configured = await explainSetupWithGemini(
    { analysis: sampleAnalysis(true), digits: 2, lang: 'bn' },
    {
      apiKey: 'fake-key',
      model: 'gemini-2.5-flash',
      now: () => 2000,
      generate: async ({ model, contents }) => {
        assert.equal(model, 'gemini-2.5-flash');
        assert.match(contents, /XAUUSD/);
        return '• বুলিশ স্ট্রাকচার এবং H1 একই দিক দেখাচ্ছে।';
      },
    },
  );
  assert.deepEqual(configured, {
    configured: true,
    lang: 'bn',
    model: 'gemini-2.5-flash',
    text: '• বুলিশ স্ট্রাকচার এবং H1 একই দিক দেখাচ্ছে।',
    generatedAt: 2000,
  });
});

test('formatExplainError extracts clean message from JSON SDK errors', () => {
  const sdkErr = new Error('got status: 429 . {"error":{"code":429,"message":"You exceeded your current quota.\\nPlease retry in 45s."}}');
  assert.equal(formatExplainError(sdkErr), 'You exceeded your current quota.');
  assert.equal(formatExplainError(new Error('Network timeout')), 'Network timeout');
});
