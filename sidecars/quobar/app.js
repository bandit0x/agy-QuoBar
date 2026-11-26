(function () {
  const { GeminiCavityFluid } = window.QuoBarGeminiFluid;
  const { loadTwinGlass, getLoadedTwinGlass, drawBakedTwinGlass } = window.QuoBarTwinGlass;

  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function sidecarFetch(path, options) {
    const f = window.sidecar?.fetch ? window.sidecar.fetch.bind(window.sidecar) : fetch;
    return f(path, options);
  }

  function fmtTokens(n) {
    if (typeof n !== 'number' || !Number.isFinite(n)) return '—';
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
    return String(Math.round(n));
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

  function renderWeekScaleSvg(reading, isNarrow) {
    const value = reading.value;
    const stale = reading.stale;
    const arc = isNarrow ? NARROW_ARC : STANDARD_ARC;
    const fraction = (value ?? 0) / 100;
    const badge = !isNarrow && value !== null ? pointerBadgeLayout(value) : null;
    return `
      <svg class="twin-scale" viewBox="${isNarrow ? '0 0 80 46' : '0 0 134 94'}" preserveAspectRatio="none">
        <path class="twin-rail" d="${arc}" ${isNarrow ? 'pathLength="100"' : ''} ${value === null ? `stroke-dasharray="${isNarrow ? '1.5 3' : '1.4 2.4'}"` : ''}/>
        ${value !== null ? `
          <g opacity="${stale ? (isNarrow ? 0.65 : 0.7) : 1}">
            ${value > 0 ? `<path class="twin-fill" d="${arc}" pathLength="100" stroke-dasharray="${value} ${isNarrow ? 101 : 100}"/>` : ''}
            ${isNarrow
              ? `<path class="twin-marker" d="${arc}" pathLength="100" stroke-dasharray=".25 110" stroke-dashoffset="${-Math.min(99.75, value)}"/>`
              : `<path class="twin-marker" d="M${dialPoint(fraction, -2)} L${dialPoint(fraction, 5.1)}"/>`}
          </g>
        ` : ''}
        ${!isNarrow ? `<path class="twin-ticks" d="${TICKS_PATH}"/>` : ''}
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
  let currentContext = null;
  let selectedConvId = '';
  let subtrackMode = 'comp';
  let trendMode = 'total';
  let drawerOpen = false;
  let narrow = window.innerWidth < 220;
  let loading = false;
  let detailsOpen = true;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function applyResponsiveScale() {
    const rootEl = document.querySelector('.quobar-root');
    if (!rootEl) return;
    const avail = window.innerWidth - 16;
    if (!narrow && avail > 0 && avail < 300) {
      rootEl.style.zoom = String(Math.max(0.74, avail / 300));
    } else {
      rootEl.style.zoom = '';
    }
  }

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
    subPanel.classList.remove('hidden');
    applyResponsiveScale();

    const pools = currentSnapshot?.pools ?? [];
    const webPool = pools[0];
    const agGemini = pools[1];
    const agPartner = pools[2];

    const dialHtml = (cfg, pool) => {
      const five = getReading(pool, 'fiveHour');
      const week = getReading(pool, 'weekly');
      const w5Hint = pool?.windows?.find((w) => w.period === 'fiveHour')?.resetHint;
      const w7Hint = pool?.windows?.find((w) => w.period === 'weekly')?.resetHint;
      const tip = [w5Hint ? `5h 重置: ${w5Hint}` : null, w7Hint ? `周重置: ${w7Hint}` : null].filter(Boolean).join(' · ');
      const row = (label, r, cls) => `<span class="${cls}">${!narrow ? `<span class="twin-key">${label}</span>` : ''}${formatValueHtml(r)}</span>`;
      return `
        <span class="twin-dial" data-pool="${cfg.key}" ${tip ? `title="${tip}"` : ''}>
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

  function updateQuotaMeta(snapshot) {
    const pools = snapshot?.pools ?? [];
    const webDiag = pools[0]?.diagnostic;
    const banner = document.getElementById('diag-banner');
    if (webDiag) {
      banner.classList.remove('hidden');
      document.getElementById('diag-text').textContent = `${webDiag.message} · ${webDiag.code}`;
    } else {
      banner.classList.add('hidden');
    }

    const totalWindows = pools.reduce((n, p) => n + (p?.windows?.length || 0), 0);
    const resetHints = pools
      .slice(1)
      .map((p) => p?.windows?.find((w) => w.period === 'fiveHour')?.resetHint)
      .filter(Boolean);
    const resetTag = resetHints[0] ? ` · 重置 ${resetHints[0]}` : '';
    const statusEl = document.getElementById('footer-status');
    if (totalWindows === 6) {
      statusEl.textContent = `三仓已读${resetTag}`;
      statusEl.dataset.tone = '';
    } else if (totalWindows > 0) {
      statusEl.textContent = `已读 ${totalWindows}/6${resetTag}`;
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

  function renderDonut(tb) {
    const arcsEl = document.getElementById('ctx-donut-arcs');
    const totalEl = document.getElementById('ctx-donut-total');
    const total = tb?.total || 0;
    totalEl.textContent = total > 0 ? fmtTokens(total) : '—';
    document.getElementById('tok-read').textContent = tb?.cacheRead ? fmtTokens(tb.cacheRead) : '—';
    document.getElementById('tok-fresh').textContent = tb?.freshInput ? fmtTokens(tb.freshInput) : '—';
    document.getElementById('tok-write').textContent = tb?.cacheWrite ? fmtTokens(tb.cacheWrite) : '—';
    document.getElementById('tok-out').textContent = tb?.output ? fmtTokens(tb.output) : '—';

    if (total <= 0) {
      arcsEl.innerHTML = '';
      return;
    }
    const circ = 2 * Math.PI * 27; // ~169.65
    const parts = [
      { val: tb.cacheRead || 0, color: '#9e7ee8' },
      { val: tb.freshInput || 0, color: '#5eb8e8' },
      { val: tb.cacheWrite || 0, color: '#efb75e' },
      { val: tb.output || 0, color: '#64c89b' },
    ];
    let offset = 0;
    arcsEl.innerHTML = parts
      .filter((p) => p.val > 0)
      .map((p) => {
        const len = (p.val / total) * circ;
        const svg = `<circle cx="44" cy="44" r="27" fill="none" stroke="${p.color}" stroke-width="7.5" stroke-dasharray="${len.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" />`;
        offset += len;
        return svg;
      })
      .join('');
  }

  function renderTrend(trend) {
    const series = trendMode === 'delta' ? (trend?.deltas || []) : (trend?.totals || []);
    const areaEl = document.getElementById('ctx-trend-area');
    const lineEl = document.getElementById('ctx-trend-line');
    const dotEl = document.getElementById('ctx-trend-dot');

    if (!series.length) {
      areaEl.setAttribute('d', '');
      lineEl.setAttribute('d', '');
      dotEl.setAttribute('opacity', '0');
      return;
    }

    const w = 264;
    const h = 46;
    const max = Math.max(1, ...series);
    const pts = series.length === 1
      ? [[0, h - 6 - (series[0] / max) * (h - 14)], [w, h - 6 - (series[0] / max) * (h - 14)]]
      : series.map((v, idx) => {
          const x = (idx / (series.length - 1)) * w;
          const y = h - 5 - (v / max) * (h - 13);
          return [x, y];
        });

    const d = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
    const areaD = `${d} L${w},${h} L0,${h} Z`;
    const last = pts[pts.length - 1];
    lineEl.setAttribute('d', d);
    areaEl.setAttribute('d', areaD);
    dotEl.setAttribute('cx', last[0].toFixed(1));
    dotEl.setAttribute('cy', last[1].toFixed(1));
    dotEl.setAttribute('opacity', '1');
  }

  function renderSubtrack(ctx) {
    if (!ctx) return;
    const r = subtrackMode === 'cache'
      ? (() => {
          const sum = Math.max(1, ctx.cacheReadPct + ctx.cacheWritePct + ctx.freshPct);
          return {
            read: Math.round((ctx.cacheReadPct / sum) * 100),
            fresh: Math.round((ctx.freshPct / sum) * 100),
            write: Math.max(0, 100 - Math.round((ctx.cacheReadPct / sum) * 100) - Math.round((ctx.freshPct / sum) * 100)),
            tools: 0,
          };
        })()
      : { read: ctx.cacheReadPct, fresh: ctx.freshPct, write: ctx.cacheWritePct, tools: ctx.toolPct };

    document.getElementById('cap-seg-read').style.width = `${r.read}%`;
    document.getElementById('cap-seg-fresh').style.width = `${r.fresh}%`;
    document.getElementById('cap-seg-write').style.width = `${r.write}%`;
    document.getElementById('cap-seg-tools').style.width = `${r.tools}%`;

    const items = [
      `<span class="ctx-legend-item"><i class="gem-dot seg-violet"></i>读缓存 ${r.read}%</span>`,
      `<span class="ctx-legend-item"><i class="gem-dot seg-aqua"></i>新增 ${r.fresh}%</span>`,
      `<span class="ctx-legend-item"><i class="gem-dot seg-gold"></i>写缓存 ${r.write}%</span>`,
    ];
    if (subtrackMode === 'comp') {
      items.push(`<span class="ctx-legend-item"><i class="gem-dot seg-jade"></i>工具 ${r.tools}%</span>`);
    }
    document.getElementById('ctx-legend').innerHTML = items.join('');
  }

  function renderContext(snap) {
    currentContext = snap;
    const comp = snap?.compaction || {};
    const lamp = document.getElementById('ctx-ls-lamp');
    const lampText = document.getElementById('ctx-ls-status');
    lamp.classList.toggle('is-offline', !snap?.connected);
    lamp.classList.toggle('is-warn', Boolean(snap?.connected && comp.thresholdState === 'warn'));
    lamp.classList.toggle('is-crit', Boolean(snap?.connected && comp.thresholdState === 'crit'));
    lampText.textContent = snap?.connected ? (comp.warnLabel || 'LS 直连') : (snap?.diagnostic?.code || '未连接');

    const select = document.getElementById('ctx-conv-select');
    const convs = snap?.conversations || [];
    if (convs.length) {
      select.innerHTML = convs
        .map((c, idx) => {
          const label = c.title || `会话 ${c.id.slice(0, 8)}`;
          const suffix = idx === 0 ? ' (最新)' : '';
          return `<option value="${c.id}">${label}${suffix}</option>`;
        })
        .join('');
      if (snap.selectedId) select.value = snap.selectedId;
    } else {
      select.innerHTML = '<option value="">暂无可用会话</option>';
    }

    document.getElementById('ctx-model-name').textContent = snap?.model || '—';
    document.getElementById('ctx-step-pill').textContent = `第 ${snap?.turnCount ?? 0} 轮 · ${snap?.stepCount ?? 0} 步`;

    const ctx = snap?.context || {};
    document.getElementById('ctx-hero-num').textContent = fmtTokens(ctx.usedTokens);
    document.getElementById('ctx-hero-cap').textContent = `/ ${fmtTokens(ctx.limitTokens)}`;
    document.getElementById('ctx-hero-pct').textContent = typeof ctx.usedPercent === 'number' ? `${ctx.usedPercent}%` : '—%';
    document.getElementById('ctx-hero-rem').textContent = `剩余 ${fmtTokens(ctx.remainingTokens)}`;

    const fill = document.getElementById('ctx-tube-fill');
    const pct = clamp(ctx.usedPercent || 0, 0, 100);
    fill.style.width = `${pct}%`;
    fill.classList.toggle('is-warn', pct >= 75 && pct < 90);
    fill.classList.toggle('is-crit', pct >= 90);

    const statusStrip = document.getElementById('ctx-status-strip');
    const warnBudgetLeft = Math.max(0, Math.round((ctx.limitTokens || 0) * 0.75) - (ctx.usedTokens || 0));
    const compNote = comp.count > 0
      ? `已压缩 ${comp.count} 次${comp.lastSavedTokens > 0 ? ` · 省 ${fmtTokens(comp.lastSavedTokens)}` : ''}`
      : (comp.thresholdState === 'crit'
          ? '⚠ 临近自动压缩'
          : comp.thresholdState === 'warn'
            ? '⚡ 占用偏高 (>75%)'
            : `未压缩 · 距预警 ${fmtTokens(warnBudgetLeft)}`);
    const burn = snap?.burnRate || {};
    const burnNote = burn.estTurnsLeft ? `速率约余 ~${burn.estTurnsLeft} 轮` : '';
    if (ctx.usedTokens > 0 || comp.count > 0) {
      statusStrip.classList.remove('hidden');
      document.getElementById('ctx-compaction-note').textContent = compNote;
      document.getElementById('ctx-burn-note').textContent = burnNote;
    } else {
      statusStrip.classList.add('hidden');
    }

    renderSubtrack(ctx);

    document.getElementById('ctx-kpi-cache').textContent = typeof ctx.cacheHitPercent === 'number' ? `${ctx.cacheHitPercent}%` : '—';
    document.getElementById('ctx-kpi-cache-bar').style.width = `${clamp(ctx.cacheHitPercent || 0, 0, 100)}%`;
    document.getElementById('ctx-kpi-total').textContent = fmtTokens(ctx.totalSessionTokens);
    document.getElementById('ctx-kpi-cost').textContent = typeof ctx.sessionCostUsd === 'number' ? `$${ctx.sessionCostUsd.toFixed(2)}` : '—';
    document.getElementById('ctx-round-cost').textContent = typeof ctx.roundCostUsd === 'number' ? `$${ctx.roundCostUsd.toFixed(2)}` : '—';

    renderDonut(snap?.tokenBreakdown);

    const spd = snap?.speed || {};
    document.getElementById('ctx-speed-status').textContent = `⚡ ${spd.statusLabel || '待生成'}`;
    document.getElementById('ctx-speed-avg').textContent = spd.avgTokPerSec ? String(Math.round(spd.avgTokPerSec)) : '—';
    document.getElementById('ctx-speed-round').textContent = spd.roundTokPerSec ? `本轮峰值 ${Math.round(spd.roundTokPerSec)} tok/s` : '本轮峰值 —';
    document.getElementById('ctx-speed-ttft').textContent = typeof spd.ttftSec === 'number' ? `${spd.ttftSec.toFixed(2)}s` : '—';
    document.getElementById('ctx-speed-out').textContent = spd.roundOutputTokens ? fmtTokens(spd.roundOutputTokens) : '—';

    const sr = spd.stageRatios || { thinking: 20, generation: 65, tools: 15 };
    document.getElementById('spd-seg-think').style.width = `${sr.thinking}%`;
    document.getElementById('spd-seg-gen').style.width = `${sr.generation}%`;
    document.getElementById('spd-seg-tool').style.width = `${sr.tools}%`;

    renderTrend(snap?.trend);

    const drw = snap?.drawer || {};
    const anat = snap?.anatomy || {};
    const skills = snap?.skills || [];

    const anatRows = [
      ['系统提示', anat.systemPct || 0, anat.systemTokens || 0, 'seg-violet'],
      ['工具定义', anat.toolDefPct || 0, anat.toolDefTokens || 0, 'seg-gold'],
      ['文件/Skill', anat.fileSkillPct || 0, anat.fileSkillTokens || 0, 'seg-jade'],
      ['历史对话', anat.historyPct || 0, anat.historyTokens || 0, 'seg-aqua'],
    ];
    document.getElementById('ctx-anatomy-list').innerHTML = anatRows
      .map(([lbl, p, tok, cls]) => `<div class="anat-row"><span>${lbl}</span><div class="anat-bar"><span class="${cls}" style="width:${p}%"></span></div><span class="anat-val">${fmtTokens(tok)}</span></div>`)
      .join('');
    document.getElementById('ctx-skill-count').textContent = `${skills.length} Skill`;
    document.getElementById('ctx-skill-row').innerHTML = skills.length
      ? skills.map((s) => `<span class="skill-chip">${s.name}${s.count > 1 ? ` ×${s.count}` : ''}</span>`).join('')
      : '<span class="skill-empty">本会话暂未触发 Skill（读入 SKILL.md 时自动捕获）</span>';

    const blocks = [];
    if (drw.recentSteps?.length) {
      blocks.push(`<div><div class="ctx-more-group-title">执行轨迹</div><div class="ctx-more-list">${drw.recentSteps.map((s) => `<span class="ctx-more-chip">${s.type}</span>`).join('')}</div></div>`);
    }
    if (drw.fileEvents?.length) {
      blocks.push(`<div><div class="ctx-more-group-title">文件变更雷达</div><div class="ctx-more-list">${drw.fileEvents.map((f) => `<span class="ctx-more-chip">${f}</span>`).join('')}</div></div>`);
    }
    if (drw.commandEvents?.length) {
      blocks.push(`<div><div class="ctx-more-group-title">终端命令审计</div><div class="ctx-more-list">${drw.commandEvents.map((c) => `<span class="ctx-more-chip">${c}</span>`).join('')}</div></div>`);
    }
    document.getElementById('ctx-more-content').innerHTML = blocks.join('') || '<div>暂无最近轨迹与审计记录</div>';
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
    updateQuotaMeta(snapshot);
  }

  async function fetchContext(manual = false) {
    try {
      const qs = new URLSearchParams();
      if (manual) qs.set('manual', '1');
      if (selectedConvId) qs.set('conversationId', selectedConvId);
      const q = qs.toString();
      const res = await sidecarFetch(`/api/context${q ? `?${q}` : ''}`, { method: 'GET' });
      if (!res.ok) return;
      const data = await res.json();
      renderContext(data);
    } catch {
      // ignore transient context poll errors
    }
  }

  async function fetchAll(manual = false) {
    if (loading) return;
    loading = true;
    const btn = document.getElementById('btn-refresh');
    btn.disabled = true;
    if (manual) document.getElementById('footer-status').textContent = '读取中…';

    try {
      const [quotaRes] = await Promise.all([
        sidecarFetch(`/api/quota${manual ? '?manual=1' : ''}`, { method: 'GET' }),
        fetchContext(manual),
      ]);
      if (!quotaRes.ok) throw new Error(`HTTP ${quotaRes.status}`);
      const data = await quotaRes.json();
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

  document.getElementById('btn-refresh').addEventListener('click', () => void fetchAll(true));
  document.getElementById('btn-details').addEventListener('click', () => {
    detailsOpen = !detailsOpen;
    document.getElementById('ctx-chassis').classList.toggle('hidden', !detailsOpen);
  });
  document.getElementById('btn-connect-web').addEventListener('click', async () => {
    try { await sidecarFetch('/api/open-web-usage', { method: 'POST' }); } catch {}
    document.getElementById('bridge-guide').classList.remove('hidden');
  });
  document.getElementById('toggle-guide').addEventListener('click', () => {
    document.getElementById('bridge-guide').classList.toggle('hidden');
  });

  document.getElementById('ctx-conv-select').addEventListener('change', (e) => {
    selectedConvId = e.target.value || '';
    void fetchContext(true);
  });
  document.getElementById('btn-subtrack-comp').addEventListener('click', () => {
    subtrackMode = 'comp';
    document.getElementById('btn-subtrack-comp').classList.add('active');
    document.getElementById('btn-subtrack-cache').classList.remove('active');
    if (currentContext?.context) renderSubtrack(currentContext.context);
  });
  document.getElementById('btn-subtrack-cache').addEventListener('click', () => {
    subtrackMode = 'cache';
    document.getElementById('btn-subtrack-cache').classList.add('active');
    document.getElementById('btn-subtrack-comp').classList.remove('active');
    if (currentContext?.context) renderSubtrack(currentContext.context);
  });
  document.getElementById('btn-trend-total').addEventListener('click', () => {
    trendMode = 'total';
    document.getElementById('btn-trend-total').classList.add('active');
    document.getElementById('btn-trend-delta').classList.remove('active');
    if (currentContext?.trend) renderTrend(currentContext.trend);
  });
  document.getElementById('btn-trend-delta').addEventListener('click', () => {
    trendMode = 'delta';
    document.getElementById('btn-trend-delta').classList.add('active');
    document.getElementById('btn-trend-total').classList.remove('active');
    if (currentContext?.trend) renderTrend(currentContext.trend);
  });
  document.getElementById('btn-ctx-drawer').addEventListener('click', () => {
    drawerOpen = !drawerOpen;
    document.getElementById('ctx-more-body').classList.toggle('hidden', !drawerOpen);
    document.getElementById('ctx-drawer-arrow').textContent = drawerOpen ? '收起 ▲' : '展开 ▼';
    document.getElementById('btn-ctx-drawer').setAttribute('aria-expanded', String(drawerOpen));
  });

  window.addEventListener('resize', () => {
    const nextNarrow = window.innerWidth < 220;
    if (nextNarrow !== narrow) {
      narrow = nextNarrow;
      buildDom();
    } else {
      applyResponsiveScale();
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
  void fetchAll(false);
  setInterval(() => void fetchAll(false), 60_000);
  setInterval(() => void fetchContext(false), 15_000);
  requestAnimationFrame(tick);
})();
