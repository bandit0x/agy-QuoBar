(() => {
  const BRIDGE_URL = 'http://127.0.0.1:47621/web-quota';
  let lastPayloadKey = '';

  const PERCENT_RE = /([-+]?\d+(?:[.,]\d+)?)\s*[%％]/;
  const FIVE_RE = /\b(?:five|5)[ -]?hours?\b|(?:5|五)\s*[个個]?\s*小[時时]/i;

  function isResetLine(lower) {
    return (
      lower.startsWith('reset') ||
      lower.includes('fully refresh in') ||
      lower.includes('完全刷新') ||
      lower.startsWith('refreshes') ||
      lower.includes('重置') ||
      lower.startsWith('刷新时间')
    );
  }

  function detectPeriod(line) {
    const lower = line.toLowerCase();
    if (isResetLine(lower)) return null;
    if (
      lower.includes('weekly') ||
      lower.includes('week limit') ||
      lower.includes('每周') ||
      lower.includes('每週') ||
      lower.includes('本周') ||
      lower.includes('本週') ||
      lower.includes('周限') ||
      lower.includes('週限')
    ) {
      return 'weekly';
    }
    if (FIVE_RE.test(lower) || lower === 'current usage' || lower === '当前用量' || lower === '目前用量') {
      return 'fiveHour';
    }
    return null;
  }

  function detectUsedDirection(line) {
    const lower = line.toLowerCase();
    if (isResetLine(lower)) return null;
    const used = ['used', 'consumed', '已用', '已使用', '已消耗'].some((w) => lower.includes(w));
    const left = ['remaining', 'left', '剩余', '剩餘', '可用'].some((w) => lower.includes(w));
    if (used === left) return null;
    return used;
  }

  function parseUsageLines(rawLines) {
    let currentPeriod = null;
    let fiveHour = null;
    let weekly = null;

    for (const raw of rawLines) {
      const line = raw.replace(/\u00a0/g, ' ').trim();
      if (!line) continue;
      const p = detectPeriod(line);
      if (p) {
        currentPeriod = p;
        continue;
      }
      if (!currentPeriod) continue;

      const lower = line.toLowerCase();
      if (isResetLine(lower)) {
        const target = currentPeriod === 'fiveHour' ? fiveHour : weekly;
        if (target && !target.resetHint) target.resetHint = line;
        continue;
      }

      const m = line.match(PERCENT_RE);
      if (m) {
        const num = Number(m[1].replace(',', '.'));
        if (!Number.isFinite(num) || num < 0 || num > 100) continue;
        const isUsed = detectUsedDirection(line);
        const remaining = isUsed === true ? Math.round((100 - num) * 10) / 10 : Math.round(num * 10) / 10;
        const entry = { remainingPercent: remaining, resetHint: null };
        if (currentPeriod === 'fiveHour' && !fiveHour) fiveHour = entry;
        if (currentPeriod === 'weekly' && !weekly) weekly = entry;
      }
    }

    if (!fiveHour && !weekly) return null;
    return { source: 'chrome-extension', fiveHour, weekly };
  }

  function collectLines() {
    const text = document.body?.innerText || '';
    const lines = text.split(/\n+/);
    // Also inspect aria-labels on progressbars / usage rows (Gemini web often puts reset hints there)
    document.querySelectorAll('[aria-label]').forEach((el) => {
      const label = el.getAttribute('aria-label');
      if (label && /[%％]|reset|重置|刷新|用量|usage/i.test(label)) {
        lines.push(label);
      }
    });
    return lines;
  }

  async function syncNow() {
    const parsed = parseUsageLines(collectLines());
    if (!parsed) return;
    const key = JSON.stringify(parsed);
    if (key === lastPayloadKey) return;
    try {
      const res = await fetch(BRIDGE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: key,
      });
      if (res.ok) lastPayloadKey = key;
    } catch {
      // QuoBar sidecar may not be running yet; ignore silently
    }
  }

  const observer = new MutationObserver(() => {
    void syncNow();
  });
  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
  }
  setInterval(() => void syncNow(), 5000);
  void syncNow();
})();
