import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  decodeRetrieveQuotaSummary,
  discoverLocalHubs,
  extractFraction,
  readWebQuotaFile,
  writeWebQuotaFile,
} from '../sidecars/quobar/quota-probe.mjs';

test('extractFraction handles direct and nested proto shapes', () => {
  assert.equal(extractFraction({ remainingFraction: 0.72 }), 0.72);
  assert.equal(extractFraction({ remaining: { remainingFraction: 0.5 } }), 0.5);
  assert.equal(extractFraction({ remaining: { case: 'remainingFraction', value: 1 } }), 1);
  assert.equal(extractFraction({ remainingFraction: 1.2 }), null);
  assert.equal(extractFraction({ remainingFraction: 0.5, remaining: { remainingFraction: 0.4 } }), null);
});

test('decodeRetrieveQuotaSummary decodes AG Gemini and AG Claude/GPT buckets', () => {
  const now = Date.parse('2026-11-26T06:00:00Z');
  const sample = {
    response: {
      groups: [
        {
          buckets: [
            { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.84, resetTime: '2026-11-26T08:15:00Z' },
            { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.46, resetTime: '2026-12-02T00:00:00Z' },
          ],
        },
        {
          buckets: [
            { bucketId: '3p-5h', window: '5h', remainingFraction: 1 },
            { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.5, resetTime: '2026-12-02T03:00:00Z' },
          ],
        },
      ],
    },
  };

  const decoded = decodeRetrieveQuotaSummary(sample, now);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.gemini.state, 'available');
  assert.equal(decoded.gemini.primaryPercent, 46);
  assert.equal(decoded.gemini.windows[0].resetHint, '2h 15m');
  assert.equal(decoded.partner.primaryPercent, 50);
  assert.equal(decoded.partner.windows[0].remainingPercent, 100);
});

test('writeWebQuotaFile and readWebQuotaFile handle fresh and stale states', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quobar-test-'));
  try {
    const file = join(dir, 'web-quota.json');
    const missing = readWebQuotaFile(file, 10_000);
    assert.equal(missing.state, 'unconnected');
    assert.equal(missing.diagnostic.code, 'QGM-211');

    const w = writeWebQuotaFile(
      { fiveHour: { remainingPercent: 72, resetHint: '3h 40m' }, weekly: { remainingPercent: 84 } },
      file,
      10_000,
    );
    assert.equal(w.ok, true);

    const fresh = readWebQuotaFile(file, 20_000);
    assert.equal(fresh.state, 'available');
    assert.equal(fresh.primaryPercent, 72);
    assert.equal(fresh.stale, false);

    const stale = readWebQuotaFile(file, 10_000 + 3 * 60 * 60 * 1000);
    assert.equal(stale.stale, true);
    assert.equal(stale.primaryPercent, 72);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('discoverLocalHubs picks newest hub_*.json', () => {
  const dir = mkdtempSync(join(tmpdir(), 'quobar-hub-'));
  try {
    writeFileSync(join(dir, 'hub_1001.json'), JSON.stringify({ httpPort: 53859, csrfToken: 'tok1', lsVersion: '2.35.0' }));
    const hubs = discoverLocalHubs(dir);
    assert.equal(hubs.length >= 1, true);
    assert.equal(hubs[0].address, '127.0.0.1:53859');
    assert.equal(hubs[0].csrfToken, 'tok1');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
