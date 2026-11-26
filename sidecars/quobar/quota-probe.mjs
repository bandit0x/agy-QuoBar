import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const AUTO_COOLDOWN_MS = 60_000;
export const MANUAL_COOLDOWN_MS = 5_000;
export const WEB_STALE_AFTER_MS = 2 * 60 * 60 * 1000;

export function getDataDir() {
  const base = process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share');
  return join(base, 'quobar');
}

export function getWebQuotaPath(dataDir = getDataDir()) {
  return join(dataDir, 'web-quota.json');
}

function clampPercent(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0 || value > 100) return null;
  return Math.round(value * 10) / 10;
}

export function extractFraction(bucket) {
  if (!bucket || typeof bucket !== 'object') return null;
  const direct = bucket.remainingFraction;
  const nestedObj = bucket.remaining;
  const nested =
    nestedObj && typeof nestedObj === 'object'
      ? nestedObj.remainingFraction ?? (nestedObj.case === 'remainingFraction' ? nestedObj.value : undefined)
      : undefined;

  if (direct !== undefined && nested !== undefined && direct !== nested) return null;
  const raw = direct ?? nested;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0 || raw > 1) return null;
  return raw;
}

export function formatResetHint(isoString, nowMs = Date.now()) {
  if (typeof isoString !== 'string' || !isoString.trim()) return null;
  const targetMs = Date.parse(isoString);
  if (!Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return '即将重置';
  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export function decodeRetrieveQuotaSummary(payload, nowMs = Date.now()) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, diagnostic: { code: 'QGM-247', message: 'AG 额度响应为空' } };
  }
  if (payload.code !== undefined && payload.code !== 0 && payload.code !== '0' && payload.code !== 'OK' && payload.code !== 'SUCCESS') {
    return { ok: false, diagnostic: { code: 'QGM-255', message: 'AG 额度接口返回错误' } };
  }
  const root = payload.response ?? payload.summary ?? payload;
  const groups = Array.isArray(root?.groups) ? root.groups : null;
  if (!groups) {
    return { ok: false, diagnostic: { code: 'QGM-247', message: 'AG 未返回额度分组' } };
  }

  const allBuckets = groups.flatMap((g) => (Array.isArray(g?.buckets) ? g.buckets : []));

  const decodePool = (prefix, label) => {
    const windows = [];
    let incomplete = false;
    for (const [suffix, period] of [
      ['5h', 'fiveHour'],
      ['weekly', 'weekly'],
    ]) {
      const id = `${prefix}-${suffix}`;
      const matches = allBuckets.filter((b) => (b?.bucketId ?? b?.id) === id);
      if (matches.length !== 1) {
        incomplete = true;
        continue;
      }
      const bucket = matches[0];
      if (bucket.disabled === true || (bucket.window !== undefined && bucket.window !== suffix)) {
        incomplete = true;
        continue;
      }
      const frac = extractFraction(bucket);
      if (frac === null) {
        incomplete = true;
        continue;
      }
      const resetIso = typeof bucket.resetTime === 'string' && Number.isFinite(Date.parse(bucket.resetTime))
        ? bucket.resetTime
        : null;
      windows.push({
        period,
        remainingPercent: Math.round(frac * 1000) / 10,
        resetIso,
        resetHint: formatResetHint(resetIso, nowMs),
      });
    }

    const lowest = windows.length
      ? Math.min(...windows.map((w) => w.remainingPercent))
      : null;

    return {
      key: prefix === 'gemini' ? 'gemini' : 'partner',
      name: label,
      source: 'desktop',
      state: windows.length > 0 ? 'available' : 'unreadable',
      primaryPercent: lowest,
      stale: false,
      observedAtMs: windows.length > 0 ? nowMs : null,
      windows,
      diagnostic: incomplete ? { code: 'QGM-247', message: '部分周期缺失或格式改变' } : null,
    };
  };

  return {
    ok: true,
    gemini: decodePool('gemini', 'AG Gemini'),
    partner: decodePool('3p', 'AG Claude/GPT'),
  };
}

export function discoverLocalHubs(daemonDir = join(homedir(), '.gemini', 'antigravity', 'daemon')) {
  const candidates = [];
  if (existsSync(daemonDir)) {
    try {
      const files = readdirSync(daemonDir)
        .filter((name) => /^hub_.*\.json$/i.test(name))
        .map((name) => {
          const full = join(daemonDir, name);
          return { full, mtimeMs: statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      for (const { full } of files) {
        try {
          const parsed = JSON.parse(readFileSync(full, 'utf-8'));
          if (parsed?.httpPort && parsed?.csrfToken) {
            candidates.push({
              address: `127.0.0.1:${parsed.httpPort}`,
              csrfToken: parsed.csrfToken,
              lsVersion: parsed.lsVersion || 'unknown',
            });
          }
        } catch {
          // ignore malformed hub file
        }
      }
    } catch {
      // ignore daemon read errors
    }
  }

  if (process.env.ANTIGRAVITY_LS_ADDRESS && process.env.ANTIGRAVITY_CSRF_TOKEN) {
    const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
    if (!candidates.some((c) => c.address === addr)) {
      candidates.push({
        address: addr,
        csrfToken: process.env.ANTIGRAVITY_CSRF_TOKEN,
        lsVersion: process.env.ANTIGRAVITY_LS_VERSION || 'env',
      });
    }
  }
  return candidates;
}

export function readWebQuotaFile(filePath = getWebQuotaPath(), nowMs = Date.now()) {
  if (!existsSync(filePath)) {
    return {
      key: 'web',
      name: 'Gemini Web',
      source: 'web',
      state: 'unconnected',
      primaryPercent: null,
      stale: false,
      observedAtMs: null,
      windows: [],
      diagnostic: { code: 'QGM-211', message: '未连接 Gemini 网页端，请安装并打开扩展或访问 gemini.google.com/usage' },
    };
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, 'utf-8'));
    const observedAtMs = typeof raw.observedAtMs === 'number' ? raw.observedAtMs : null;
    const windows = [];
    const h5 = clampPercent(raw.fiveHour?.remainingPercent);
    if (h5 !== null) {
      windows.push({
        period: 'fiveHour',
        remainingPercent: h5,
        resetIso: null,
        resetHint: typeof raw.fiveHour?.resetHint === 'string' ? raw.fiveHour.resetHint : null,
      });
    }
    const wk = clampPercent(raw.weekly?.remainingPercent);
    if (wk !== null) {
      windows.push({
        period: 'weekly',
        remainingPercent: wk,
        resetIso: null,
        resetHint: typeof raw.weekly?.resetHint === 'string' ? raw.weekly.resetHint : null,
      });
    }
    if (!windows.length) {
      return {
        key: 'web',
        name: 'Gemini Web',
        source: 'web',
        state: 'unreadable',
        primaryPercent: null,
        stale: false,
        observedAtMs,
        windows: [],
        diagnostic: { code: 'QGM-212', message: '网页端未解析到有效百分比' },
      };
    }
    const stale = observedAtMs !== null && nowMs - observedAtMs > WEB_STALE_AFTER_MS;
    return {
      key: 'web',
      name: 'Gemini Web',
      source: 'chrome-extension',
      state: 'available',
      primaryPercent: Math.min(...windows.map((w) => w.remainingPercent)),
      stale,
      observedAtMs,
      windows,
      diagnostic: stale ? { code: 'QGM-213', message: '网页端超过 2 小时未同步，显示上次值' } : null,
    };
  } catch {
    return {
      key: 'web',
      name: 'Gemini Web',
      source: 'web',
      state: 'unreadable',
      primaryPercent: null,
      stale: false,
      observedAtMs: null,
      windows: [],
      diagnostic: { code: 'QGM-214', message: '网页端本地缓存损坏' },
    };
  }
}

export function writeWebQuotaFile(payload, filePath = getWebQuotaPath(), nowMs = Date.now()) {
  const h5 = payload?.fiveHour?.remainingPercent !== undefined ? clampPercent(Number(payload.fiveHour.remainingPercent)) : null;
  const wk = payload?.weekly?.remainingPercent !== undefined ? clampPercent(Number(payload.weekly.remainingPercent)) : null;
  if (h5 === null && wk === null) {
    return { ok: false, code: 'QGM-215', message: '未提供有效的 remainingPercent (0-100)' };
  }
  const record = {
    observedAtMs: nowMs,
    source: typeof payload?.source === 'string' ? payload.source : 'chrome-extension',
    fiveHour: h5 !== null ? { remainingPercent: h5, resetHint: payload.fiveHour?.resetHint ?? null } : null,
    weekly: wk !== null ? { remainingPercent: wk, resetHint: payload.weekly?.resetHint ?? null } : null,
  };
  mkdirSync(join(filePath, '..'), { recursive: true });
  writeFileSync(filePath, JSON.stringify(record, null, 2), 'utf-8');
  return { ok: true, record };
}

export class QuotaProbeService {
  constructor() {
    this.cachedAg = null;
    this.lastAgAtMs = 0;
  }

  async fetchAgQuotas(manual = false) {
    const nowMs = Date.now();
    const cooldown = manual ? MANUAL_COOLDOWN_MS : AUTO_COOLDOWN_MS;
    if (this.cachedAg && nowMs - this.lastAgAtMs < cooldown) {
      return this.cachedAg;
    }

    const hubs = discoverLocalHubs();
    if (!hubs.length) {
      const unavailable = (key, name) => ({
        key,
        name,
        source: 'desktop',
        state: 'absent',
        primaryPercent: null,
        stale: false,
        observedAtMs: null,
        windows: [],
        diagnostic: { code: 'QGM-230', message: '未检测到本地 Antigravity 运行时' },
      });
      return {
        gemini: unavailable('gemini', 'AG Gemini'),
        partner: unavailable('partner', 'AG Claude/GPT'),
        hubVersion: null,
      };
    }

    let lastErr = { code: 'QGM-248', message: '无法连接本地 Language Server' };
    for (const hub of hubs) {
      try {
        const res = await fetch(`http://${hub.address}/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-codeium-csrf-token': hub.csrfToken,
          },
          body: '{}',
          signal: AbortSignal.timeout(4000),
        });
        if (!res.ok) {
          lastErr = { code: 'QGM-255', message: `Language Server HTTP ${res.status}` };
          continue;
        }
        const json = await res.json();
        const decoded = decodeRetrieveQuotaSummary(json, nowMs);
        if (decoded.ok) {
          this.cachedAg = { gemini: decoded.gemini, partner: decoded.partner, hubVersion: hub.lsVersion };
          this.lastAgAtMs = nowMs;
          return this.cachedAg;
        }
        lastErr = decoded.diagnostic;
      } catch (err) {
        lastErr = { code: 'QGM-248', message: err?.message || '连接本地 Language Server 失败' };
      }
    }

    if (this.cachedAg) {
      return {
        gemini: { ...this.cachedAg.gemini, stale: true, diagnostic: lastErr },
        partner: { ...this.cachedAg.partner, stale: true, diagnostic: lastErr },
        hubVersion: this.cachedAg.hubVersion,
      };
    }

    const failed = (key, name) => ({
      key,
      name,
      source: 'desktop',
      state: 'failed',
      primaryPercent: null,
      stale: false,
      observedAtMs: null,
      windows: [],
      diagnostic: lastErr,
    });
    return {
      gemini: failed('gemini', 'AG Gemini'),
      partner: failed('partner', 'AG Claude/GPT'),
      hubVersion: null,
    };
  }

  async snapshot(manual = false) {
    const nowMs = Date.now();
    const [ag, web] = await Promise.all([
      this.fetchAgQuotas(manual),
      Promise.resolve(readWebQuotaFile(getWebQuotaPath(), nowMs)),
    ]);
    return {
      observedAtMs: nowMs,
      hubVersion: ag.hubVersion,
      // Order matches QuoDex Tri-Chamber: [Web, AG Gemini, AG Claude/GPT]
      pools: [web, ag.gemini, ag.partner],
    };
  }
}
