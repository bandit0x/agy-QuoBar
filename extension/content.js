(() => {
  const BRIDGE_URL = 'http://127.0.0.1:47621/web-quota';
  let lastPayloadKey = '';

  function parseUsageLimits(text) {
    if (!text) return null;
    const normalized = text.replace(/\u00a0/g, ' ');
    const lines = normalized.split(/\n+/).map((s) => s.trim()).filter(Boolean);

    let fiveHour = null;
    let weekly = null;

    const extractPct = (str) => {
      const m = str.match(/(\d+(?:\.\d+)?)\s*%/);
      if (!m) return null;
      const num = Number(m[1]);
      if (!Number.isFinite(num) || num < 0 || num > 100) return null;
      // If text says "used" / "已用", convert to remaining
      if (/used|已使用|已用/i.test(str) && !/remaining|剩余/i.test(str)) {
        return Math.round((100 - num) * 10) / 10;
      }
      return Math.round(num * 10) / 10;
    };

    const extractReset = (str) => {
      const m = str.match(/(?:resets?|重置|刷新)[^\n]{0,40}/i);
      return m ? m[0].trim() : null;
    };

    for (let i = 0; i < lines.length; i += 1) {
      const windowText = [lines[i], lines[i + 1] || '', lines[i + 2] || ''].join(' ');
      if (fiveHour === null && /(5[\s-]*(?:hour|hr|小时)|5h)/i.test(lines[i])) {
        const pct = extractPct(windowText);
        if (pct !== null) {
          fiveHour = { remainingPercent: pct, resetHint: extractReset(windowText) };
        }
      }
      if (weekly === null && /(weekly|week|每周|一周|7[\s-]*(?:day|天))/i.test(lines[i])) {
        const pct = extractPct(windowText);
        if (pct !== null) {
          weekly = { remainingPercent: pct, resetHint: extractReset(windowText) };
        }
      }
    }

    if (!fiveHour && !weekly) return null;
    return { source: 'chrome-extension', fiveHour, weekly };
  }

  async function syncNow() {
    if (!location.pathname.includes('usage')) return;
    const text = document.body?.innerText || '';
    const parsed = parseUsageLimits(text);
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
  setInterval(() => void syncNow(), 15_000);
  void syncNow();
})();
