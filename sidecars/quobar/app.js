(function () {
  const { GeminiCavityFluid } = window.QuoBarGeminiFluid;
  const { loadTwinGlass, getLoadedTwinGlass, drawBakedTwinGlass } = window.QuoBarTwinGlass;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function sidecarFetch(path, options) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    return f(path, options);
  }

  // Elliptical week scale math ported verbatim from QuoDex GeminiTwinChambers.tsx
  function dialPoint(fraction, inset) {
    const angle = Math.PI * (1 - fraction);
    const x = 67 + (61 - inset) * Math.cos(angle);
    const y = 48 - (42 - inset) * Math.sin(angle);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }

  const TICKS_PATH = Array.from({ length: 21 }, (_, i) =>
    `M${dialPoint(i / 20, -1.1)} L${dialPoint(i / 20, i % 5 ? 0.9 : 2.6)}`
  ).join(' ');
  const STANDARD_ARC = 'M6,48 A61,42 0 0 1 128,48';
  const NARROW_ARC = 'M1.5 12 C1.5 4.4 1.5 1.45 5.7 1.4 Q40 .8 74.3 1.4 C78.5 1.45 78.5 4.4 78.5 12';

  function pointerBadgeLayout(value) {
    const fraction = clamp(value / 100, 0, 1);
    const angle = Math.PI * (1 - fraction);
    const text = `${Number(value.toFixed(1))}%`;
    const rawX = 67 + (61 - 11.5) * Math.cos(angle);
    const rawY = 48 - (42 - 12.2) * Math.sin(angle);
    const y = rawY - Math.pow(Math.abs(Math.cos(angle)), 3) * 3.8;
    const width = Math.max(15, text.length * 4.9 + 6);
    const halfWidth = width / 2;
    const cx = clamp(rawX + Math.cos(angle) * (-halfWidth * 0.45), 11 + halfWidth, 123 - halfWidth);
    return { text, cx, y, width, height: 10.6 };
  }

  function renderWeekScaleSvg(reading, narrow) {
    const value = reading.value;
    const stale = reading.stale;
    const arc = narrow ? NARROW_ARC : STANDARD_ARC;
    const fraction = (value ?? 0) / 100;
    const badge = !narrow && value !== null ? pointerBadgeLayout(value) : null;
    return `
      <svg class="twin-scale" viewBox="${narrow ? '0 0 80 46' : '0 0 134 94'}" preserveAspectRatio="none">
        <path class="twin-rail" d="${arc}" ${narrow ? 'pathLength="100"' : ''} ${value === null ? `stroke-dasharray="${narrow ? '1.5 3' : '1.4 2.4'}"` : ''}/>
        ${value !== null ? `
          <g opacity="${stale ? (narrow ? 0.65 : 0.7) : 1}">
            ${value > 0 ? `<path class="twin-fill" d="${arc}" pathLength="100" stroke-dasharray="${value} ${narrow ? 101 : 100}"/>` : ''}
            ${narrow
              ? `<path class="twin-marker" d="${arc}" pathLength="100" stroke-dasharray=".25 110" stroke-dashoffset="${-Math.min(99.75, value)}"/>`
              : `<path class="twin-marker" d="M${dialPoint(fraction, -2)} L${dialPoint(fraction, 5.1)}"/>`}
          </g>
        ` : ''}
        ${!narrow ? `<path class="twin-ticks" d="${TICKS_PATH}"/>` : ''}
        ${badge ? `
          <g class="twin-pointer-badge" opacity="${stale ? 0.78 : 1}">
            <rect class="twin-pointer-pill" x="${(badge.cx - badge.width / 2).toFixed(2)}" y="${(badge.y - badge.height / 2).toFixed(2)}" width="${badge.width.toFixed(2)}" height="${badge.height}" rx="3.4"/>
            <text class="twin-pointer-value" x="${badge.cx.toFixed(2)}" y="${(badge.y + 0.4).toFixed(2)}" text-anchor="middle" dominant-baseline="central">${badge.text}</text>
          </g>
        ` : ''}
      </svg>
    `;
  }

  function getReading(pool, period) {
    if (!pool || !Array.isArray(pool.windows)) return { value: null, stale: false };
    const win = pool.windows.find((w) => w.period === period);
    if (!win || typeof win.remainingPercent !== 'number') return { value: null, stale: false };
    return { value: win.remainingPercent, stale: Boolean(pool.stale) };
  }

  function formatValueHtml(reading) {
    if (reading.value === null) return '<span class="twin-value">—</span>';
    const num = Number(reading.value.toFixed(1));
    return `<span class="twin-value">${num}%${reading.stale ? '<small class="twin-old">上次</small>' : ''}</span>`;
  }

  const chambers = {
    gemini: { key: 'gemini', name: 'AG Gemini', violet: false, fluid: new GeminiCavityFluid(0.46), from: 0, target: 0, visible: 0, start: 0, state: null },
    partner: { key: 'partner', name: 'AG Claude/GPT', violet: true, fluid: new GeminiCavityFluid(0.72), from: 0, target: 0, visible: 0, start: 0, state: null },
  };

  let currentSnapshot = null;
  let narrow = window.innerWidth < 312;
  let loading = false;
  let detailsOpen = true;
  let reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  loadTwinGlass('standard').catch(() => {});
  loadTwinGlass('narrow').catch(() => {});

  function buildDom() {
    const surface = document.getElementById('twin-surface');
    const root = document.getElementById('twin-root');
    const instruments = document.getElementById('twin-instruments');
    const footer = document.getElementById('twin-footer');
    const subPanel = document.getElementById('sub-panel');

    surface.classList.toggle('gemini-twin-surface--narrow', narrow);
    root.className = `gemini-twin ${narrow ? 'gemini-twin--narrow' : 'gemini-twin--standard'}`;
    footer.style.display = narrow ? 'none' : 'grid';
    subPanel.classList.toggle('hidden', narrow);

    const pools = currentSnapshot?.pools ?? [];
    const webPool = pools[0];
    const agGemini = pools[1];
    const agPartner = pools[2];

    const dialHtml = (cfg, pool) => {
      const five = getReading(pool, 'fiveHour');
      const week = getReading(pool, 'weekly');
      const row = (label, r, cls) => `<span class="${cls}">${!narrow ? `<span class="twin-key">${label}</span>` : ''}${formatValueHtml(r)}</span>`;
      return `
        <span class="twin-dial" data-pool="${cfg.key}">
          <span class="twin-cavity"><canvas data-dial="${cfg.key}" aria-hidden="true"></canvas></span>
          ${renderWeekScaleSvg(week, narrow)}
          <b class="twin-source">${cfg.name}</b>
          ${narrow ? `${row('一周', week, 'twin-week')}${row('5 小时', five, 'twin-five')}` : row('5 小时', five, 'twin-five')}
        </span>
      `;
    };

    const webFive = getReading(webPool, 'fiveHour');
    const webWeek = getReading(webPool, 'weekly');
    const webRow = (label, r, cls) => `<span class="${cls}">${!narrow ? `<span class="twin-key">${label}</span>` : ''}${formatValueHtml(r)}</span>`;
    const webPlaque = `
      <span class="twin-plaque" data-pool="web">
        <b class="twin-source">${narrow ? 'Web' : 'Gemini Web'}</b>
        ${narrow ? `${webRow('一周', webWeek, 'twin-week')}${webRow('5 小时', webFive, 'twin-five')}` : `${webRow('5 小时', webFive, 'twin-five')}${webRow('一周', webWeek, 'twin-week')}`}
      </span>
    `;

    const dials = `${dialHtml(chambers.gemini, agGemini)}${dialHtml(chambers.partner, agPartner)}`;
    instruments.innerHTML = narrow
      ? `<span class="twin-periods" aria-hidden="true"><span>一周</span><span>5 小时</span></span>${dials}${webPlaque}`
      : `<span class="twin-pair">${dials}</span>${webPlaque}`;
  }

  function updateDetails(snapshot) {
    const pools = snapshot?.pools ?? [];
    const fmt = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${Number(v.toFixed(1))}%` : '—');
    const rows = [pools[1], pools[2], pools[0]].map((pool, i) => {
      const name = ['AG Gemini', 'AG Claude/GPT', 'Gemini Web'][i];
      const w5 = pool?.windows?.find((w) => w.period === 'fiveHour');
      const w7 = pool?.windows?.find((w) => w.period === 'weekly');
      const reset = w5?.resetHint || w7?.resetHint || (pool?.state === 'unconnected' ? '未连' : '—');
      const stale = pool?.stale ? ' 上次' : '';
      return `<tr><th>${name}</th><td>${fmt(w5?.remainingPercent)}${stale}</td><td>${fmt(w7?.remainingPercent)}</td><td>${reset}</td></tr>`;
    });
    document.getElementById('detail-tbody').innerHTML = rows.join('');

    const webDiag = pools[0]?.diagnostic;
    const banner = document.getElementById('diag-banner');
    if (webDiag) {
      banner.classList.remove('hidden');
      document.getElementById('diag-text').textContent = `${webDiag.message} · ${webDiag.code}`;
    } else {
      banner.classList.add('hidden');
    }

    const totalWindows = pools.reduce((n, p) => n + (p?.windows?.length || 0), 0);
    const statusEl = document.getElementById('footer-status');
    if (totalWindows === 6) {
      statusEl.textContent = '三仓已读取';
      statusEl.dataset.tone = '';
    } else if (totalWindows > 0) {
      statusEl.textContent = `已读 ${totalWindows}/6`;
      statusEl.dataset.tone = 'warning';
    } else {
      statusEl.textContent = '等待读取';
      statusEl.dataset.tone = 'warning';
    }

    const t = new Date(snapshot?.observedAtMs || Date.now());
    const hh = String(t.getHours()).padStart(2, '0');
    const mm = String(t.getMinutes()).padStart(2, '0');
    const ss = String(t.getSeconds()).padStart(2, '0');
    document.getElementById('sync-meta').textContent = `同步于 ${hh}:${mm}:${ss}`;
  }

  function applySnapshot(snapshot) {
    currentSnapshot = snapshot;
    const now = performance.now();
    const pools = snapshot?.pools ?? [];

    for (const [key, idx] of [['gemini', 1], ['partner', 2]]) {
      const rt = chambers[key];
      const five = getReading(pools[idx], 'fiveHour');
      rt.from = rt.visible;
      rt.target = five.value ?? 0;
      rt.start = now;
    }

    buildDom();
    updateDetails(snapshot);
  }

  async function fetchQuota(manual = false) {
    if (loading) return;
    loading = true;
    const btn = document.getElementById('btn-refresh');
    btn.disabled = true;
    if (manual) document.getElementById('footer-status').textContent = '读取中…';

    try {
      const res = await sidecarFetch(`/api/quota${manual ? '?manual=1' : ''}`, { method: 'GET' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      applySnapshot(data);
      if (manual && !reducedMotion) {
        pushMotion({ velocityX: 0.32, velocityY: -0.08, phase: 'released', elapsedMs: 16.7 });
      }
    } catch (err) {
      const statusEl = document.getElementById('footer-status');
      statusEl.textContent = '读取失败 · QGM-248';
      statusEl.dataset.tone = 'error';
      document.getElementById('sync-meta').textContent = `错误: ${err?.message || '未知'}`;
    } finally {
      loading = false;
      btn.disabled = false;
    }
  }

  function pushMotion(sample) {
    if (reducedMotion) return;
    chambers.gemini.fluid.pushMotion(sample);
    chambers.partner.fluid.pushMotion(sample);
  }

  const surfaceEl = document.getElementById('twin-surface');
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let lastMoveTime = 0;

  surfaceEl.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    lastMoveTime = performance.now();
    surfaceEl.classList.add('is-dragging');
  });

  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const now = performance.now();
    const dt = Math.max(6, now - lastMoveTime);
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    lastMoveTime = now;
    pushMotion({ velocityX: dx / dt, velocityY: dy / dt, phase: 'dragging', elapsedMs: dt });
  });

  window.addEventListener('pointerup', () => {
    if (!dragging) return;
    dragging = false;
    surfaceEl.classList.remove('is-dragging');
    pushMotion({ velocityX: 0, velocityY: 0, phase: 'released', elapsedMs: 16.7 });
  });

  document.getElementById('btn-refresh').addEventListener('click', () => void fetchQuota(true));
  document.getElementById('btn-details').addEventListener('click', () => {
    detailsOpen = !detailsOpen;
    document.getElementById('detail-card').classList.toggle('hidden', !detailsOpen);
  });
  document.getElementById('btn-connect-web').addEventListener('click', async () => {
    try { await sidecarFetch('/api/open-web-usage', { method: 'POST' }); } catch {}
    document.getElementById('bridge-guide').classList.remove('hidden');
  });
  document.getElementById('toggle-guide').addEventListener('click', () => {
    document.getElementById('bridge-guide').classList.toggle('hidden');
  });

  window.addEventListener('resize', () => {
    const nextNarrow = window.innerWidth < 312;
    if (nextNarrow !== narrow) {
      narrow = nextNarrow;
      buildDom();
    }
  });

  let prev = performance.now();
  function tick(now) {
    const elapsed = clamp(now - prev, 4, 40);
    prev = now;
    const layout = narrow ? 'narrow' : 'standard';
    const texture = getLoadedTwinGlass(layout);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    for (const key of ['gemini', 'partner']) {
      const rt = chambers[key];
      const canvas = document.querySelector(`canvas[data-dial="${key}"]`);
      if (!canvas) continue;
      const bounds = canvas.getBoundingClientRect();
      if (bounds.width <= 0 || bounds.height <= 0) continue;
      const pw = Math.max(1, Math.round(bounds.width * dpr));
      const ph = Math.max(1, Math.round(bounds.height * dpr));
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }

      const p = reducedMotion ? 1 : clamp((now - rt.start) / 380, 0, 1);
      rt.visible = rt.target + (rt.from - rt.target) * Math.pow(1 - p, 3);
      if (!reducedMotion) {
        rt.state = rt.fluid.step(elapsed, rt.visible, narrow);
      }

      if (texture) {
        const ctx = canvas.getContext('2d');
        ctx.resetTransform();
        drawBakedTwinGlass(ctx, texture, layout, pw, ph, rt.violet, rt.visible, rt.state);
      }
    }
    requestAnimationFrame(tick);
  }

  buildDom();
  void fetchQuota(false);
  setInterval(() => void fetchQuota(false), 60_000);
  requestAnimationFrame(tick);
})();
