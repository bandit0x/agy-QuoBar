(function () {
  const { createOpticalShellRenderer } = window.QuoBarShell;
  const { deriveFluidDynamics, FluidBodyMomentum, FluidImpulseLag, FluidSurface } = window.QuoBarFluid;
  const { drawGeminiGlass, loadGeminiGlass } = window.QuoBarGlass;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const SEEDS = [0.23, 0.46, 0.72];
  const ACCENTS = ['iris', 'indigo', 'orchid'];

  function sidecarFetch(path, options) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    return f(path, options);
  }

  const chambers = SEEDS.map((seed, index) => ({
    seed,
    accent: ACCENTS[index],
    surface: new FluidSurface(56),
    body: new FluidBodyMomentum(),
    lag: new FluidImpulseLag(),
    dynamics: deriveFluidDynamics(0, seed),
    visibleLevel: 0,
    fromLevel: 0,
    targetLevel: 0,
    transStart: 0,
    hasLiquid: false,
  }));

  let reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let atlasImage = null;
  let shellMotion = 0;
  let loading = false;

  const shellCanvas = document.getElementById('optical-shell');
  let shellRenderer = null;
  try {
    shellRenderer = createOpticalShellRenderer(shellCanvas);
  } catch {
    shellRenderer = null;
  }

  loadGeminiGlass('/gemini-glass.webp')
    .then((img) => { atlasImage = img; })
    .catch(() => {});

  function updateResponsiveLayout() {
    const narrow = window.innerWidth < 292;
    const scaler = document.getElementById('qd-scaler');
    const shell = document.getElementById('glass-shell');
    const grid = document.getElementById('chambers');
    const footer = document.getElementById('shell-footer');
    const subPanel = document.getElementById('sub-panel');

    if (narrow) {
      const w = Math.max(216, window.innerWidth - 20);
      scaler.style.width = `${w}px`;
      scaler.style.height = '48px';
      shell.classList.add('glass-shell--collapsed');
      grid.classList.add('gemini-chambers--collapsed');
      footer.style.display = 'none';
      subPanel.classList.add('hidden');
    } else {
      scaler.style.width = '300px';
      scaler.style.height = '130px';
      shell.classList.remove('glass-shell--collapsed');
      grid.classList.remove('gemini-chambers--collapsed');
      footer.style.display = 'flex';
      subPanel.classList.remove('hidden');
    }
  }

  function fmtPercent(v) {
    if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
    return `${Number(v.toFixed(1))}%`;
  }

  function renderSnapshot(snapshot) {
    const now = performance.now();
    const pools = Array.isArray(snapshot?.pools) ? snapshot.pools : [];
    const chamberEls = document.querySelectorAll('.gemini-chamber');

    let availableCount = 0;
    const rows = [];

    for (let i = 0; i < 3; i += 1) {
      const pool = pools[i];
      const rt = chambers[i];
      const cell = chamberEls[i];
      const val = pool?.primaryPercent;
      const known = typeof val === 'number' && Number.isFinite(val);

      if (known) availableCount += 1;
      cell.dataset.stale = pool?.stale ? 'true' : 'false';

      const numEl = cell.querySelector('.val-num');
      const unitEl = cell.querySelector('.gemini-readout__unit');
      if (known) {
        numEl.textContent = String(Number(val.toFixed(1)));
        unitEl.style.display = '';
        rt.hasLiquid = true;
        rt.fromLevel = rt.visibleLevel;
        rt.targetLevel = val;
        rt.transStart = now;
        rt.dynamics = deriveFluidDynamics(val, rt.seed);
        rt.surface.configure(rt.dynamics);
        rt.body.configure(rt.dynamics);
      } else {
        numEl.textContent = '—';
        unitEl.style.display = 'none';
        rt.hasLiquid = false;
        rt.fromLevel = rt.visibleLevel;
        rt.targetLevel = 0;
        rt.transStart = now;
      }

      const w5 = pool?.windows?.find((w) => w.period === 'fiveHour');
      const w7 = pool?.windows?.find((w) => w.period === 'weekly');
      const resetText = w5?.resetHint || w7?.resetHint || (pool?.state === 'unconnected' ? '未连' : '—');
      const staleTag = pool?.stale ? ' 上次' : '';

      rows.push(`
        <tr>
          <th>${pool?.name || ['Gemini Web', 'AG Gemini', 'AG Claude/GPT'][i]}</th>
          <td>${fmtPercent(w5?.remainingPercent)}${staleTag}</td>
          <td>${fmtPercent(w7?.remainingPercent)}</td>
          <td>${resetText}</td>
        </tr>
      `);
    }

    document.getElementById('detail-tbody').innerHTML = rows.join('');

    const webPool = pools[0];
    const diagBanner = document.getElementById('diag-banner');
    const diagText = document.getElementById('diag-text');
    if (webPool?.diagnostic) {
      diagBanner.classList.remove('hidden');
      diagText.textContent = `${webPool.diagnostic.message} · ${webPool.diagnostic.code}`;
    } else {
      diagBanner.classList.add('hidden');
    }

    const footerStatus = document.getElementById('footer-status');
    if (availableCount === 3) footerStatus.textContent = '三仓已读取';
    else if (availableCount > 0) footerStatus.textContent = `已读 ${availableCount}/3 仓`;
    else footerStatus.textContent = '等待读取';

    const t = new Date(snapshot?.observedAtMs || Date.now());
    const hh = String(t.getHours()).padStart(2, '0');
    const mm = String(t.getMinutes()).padStart(2, '0');
    const ss = String(t.getSeconds()).padStart(2, '0');
    document.getElementById('sync-meta').textContent = `同步于 ${hh}:${mm}:${ss}`;
  }

  async function fetchQuota(manual = false) {
    if (loading) return;
    loading = true;
    const btn = document.getElementById('footer-refresh');
    btn.disabled = true;
    btn.textContent = '刷新中…';
    if (manual) document.getElementById('footer-status').textContent = '正在读取…';

    try {
      const res = await sidecarFetch(`/api/quota${manual ? '?manual=1' : ''}`, { method: 'GET' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      renderSnapshot(data);
      if (manual && !reducedMotion) pushImpulse(0.65, -0.22, true);
    } catch (err) {
      const msg = err?.message || '请求异常';
      document.getElementById('footer-status').textContent = `读取失败 · QGM-248`;
      document.getElementById('sync-meta').textContent = `错误: ${msg}`;
    } finally {
      loading = false;
      btn.disabled = false;
      btn.textContent = '刷新';
    }
  }

  function pushImpulse(ax, ay, released) {
    if (reducedMotion) return;
    shellMotion = clamp(shellMotion + Math.abs(ax) * 0.45, 0, 1);
    for (const rt of chambers) rt.lag.push(ax, ay, released);
  }

  const doubleEl = document.getElementById('qd-double');
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  let vx = 0;
  let vy = 0;

  doubleEl.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
    vx = 0;
    vy = 0;
    doubleEl.classList.add('is-dragging');
  });

  window.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    const ax = clamp((dx - vx) * 0.14 + dx * 0.04, -2.2, 2.2);
    const ay = clamp((dy - vy) * 0.12 + dy * 0.03, -1.8, 1.8);
    vx = dx;
    vy = dy;
    pushImpulse(ax, ay, false);
  });

  window.addEventListener('pointerup', () => {
    if (!dragging) return;
    dragging = false;
    doubleEl.classList.remove('is-dragging');
    pushImpulse(clamp(-vx * 0.16, -2.0, 2.0), clamp(-vy * 0.12, -1.5, 1.5), true);
  });

  document.getElementById('footer-refresh').addEventListener('click', () => void fetchQuota(true));
  document.getElementById('btn-connect-web').addEventListener('click', async () => {
    try {
      await sidecarFetch('/api/open-web-usage', { method: 'POST' });
    } catch {
      // ignore
    }
    document.getElementById('bridge-guide').classList.remove('hidden');
  });
  document.getElementById('toggle-guide').addEventListener('click', () => {
    document.getElementById('bridge-guide').classList.toggle('hidden');
  });

  window.addEventListener('resize', updateResponsiveLayout);
  updateResponsiveLayout();

  const canvases = Array.from(document.querySelectorAll('.gemini-chamber canvas'));
  let prev = performance.now();

  function tick(now) {
    const elapsed = Math.min(40, Math.max(4, now - prev));
    const frameScale = clamp(elapsed / 16.667, 0.35, 2);
    prev = now;

    shellMotion *= Math.exp(-elapsed / 260);
    if (shellRenderer) {
      shellRenderer.render(reducedMotion ? 0 : now, reducedMotion ? 0 : shellMotion, 0.96);
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (let i = 0; i < 3; i += 1) {
      const rt = chambers[i];
      const canvas = canvases[i];
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      if (w <= 0 || h <= 0) continue;
      const pw = Math.round(w * dpr);
      const ph = Math.round(h * dpr);
      if (canvas.width !== pw || canvas.height !== ph) {
        canvas.width = pw;
        canvas.height = ph;
      }

      if (!reducedMotion) {
        const imp = rt.lag.step(elapsed);
        if (imp) {
          rt.surface.disturb(imp[0], imp[1]);
          rt.body.disturb(imp[0], imp[1]);
        }
        rt.surface.step(frameScale);
        rt.body.step(frameScale);
      }

      const p = reducedMotion ? 1 : clamp((now - rt.transStart) / 600, 0, 1);
      rt.visibleLevel = rt.targetLevel + (rt.fromLevel - rt.targetLevel) * Math.pow(1 - p, 3);
      const drawLevel = rt.hasLiquid ? rt.visibleLevel : 0;

      if (atlasImage) {
        const ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        drawGeminiGlass(
          ctx,
          atlasImage,
          rt.accent,
          w,
          h,
          drawLevel,
          rt.surface.heights,
          now * rt.dynamics.flowScale,
          !reducedMotion,
          rt.dynamics.phaseOffset,
          rt.body.offset,
          rt.body.agitation,
          rt.body.lateralMomentum,
        );
      }
    }
    requestAnimationFrame(tick);
  }

  void fetchQuota(false);
  setInterval(() => void fetchQuota(false), 60_000);
  requestAnimationFrame(tick);
})();
