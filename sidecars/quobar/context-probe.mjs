import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { discoverLocalHubs } from './quota-probe.mjs';

const UUID_RE = /^[a-f\d-]{36}$/i;
const DEFAULT_CONTEXT_LIMIT = 1_000_000;
const MODEL_CONFIG_TTL_MS = 5 * 60_000;
const AUTO_COOLDOWN_MS = 10_000;
const MANUAL_COOLDOWN_MS = 2_000;

export function parseDurationSeconds(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val >= 0 ? val : null;
  if (typeof val === 'string') {
    const m = val.trim().match(/^(-?\d+(?:\.\d+)?)\s*s$/i);
    if (m) {
      const n = Number(m[1]);
      return Number.isFinite(n) && n >= 0 ? n : null;
    }
    const ms = val.trim().match(/^(-?\d+(?:\.\d+)?)\s*ms$/i);
    if (ms) {
      const n = Number(ms[1]) / 1000;
      return Number.isFinite(n) && n >= 0 ? n : null;
    }
  }
  if (val && typeof val === 'object') {
    const sec = Number(val.seconds ?? 0);
    const nanos = Number(val.nanos ?? 0);
    if (Number.isFinite(sec) && Number.isFinite(nanos)) {
      const total = sec + nanos / 1e9;
      return total >= 0 ? total : null;
    }
  }
  return null;
}

function toNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function estimateTokensFromChars(chars) {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.round(chars / 3.6);
}

export function extractSkillNamesFromText(text) {
  if (typeof text !== 'string' || !text) return [];
  const found = [];
  const re = /([A-Za-z0-9_.-]+)[\\/]SKILL\.md/gi;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[1]) found.push(m[1]);
  }
  return found;
}

const NON_TOOL_STEP_TYPES = new Set([
  'USER_INPUT',
  'PLANNER_RESPONSE',
  'CHECKPOINT',
  'COMPACT',
  'CONVERSATION_HISTORY',
  'SYSTEM_MESSAGE',
  'EPHEMERAL_MESSAGE',
  'ERROR_MESSAGE',
]);

function parseToolArgs(tc) {
  if (!tc || typeof tc !== 'object') return {};
  if (tc.args && typeof tc.args === 'object') return tc.args;
  if (tc.arguments && typeof tc.arguments === 'object') return tc.arguments;
  const raw = tc.argumentsJson ?? tc.arguments_json;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

export function classifyToolExecution(rawName, args = {}, step = null) {
  const name = String(rawName || '').trim();
  if (!name) return null;

  if (name.toLowerCase() === 'call_mcp_tool') {
    const server = String(args.ServerName ?? args.serverName ?? args.server_name ?? '').trim();
    const tool = String(args.ToolName ?? args.toolName ?? args.tool_name ?? '').trim();
    const label = server && tool ? `${server} · ${tool}` : (tool || server || 'call_mcp_tool');
    return { kind: 'mcp', name: label };
  }

  if (name.startsWith('mcp_')) {
    const rest = name.slice(4);
    const dupServer = rest.match(/^([a-z0-9-]+)_\1_(.+)$/i);
    const label = dupServer ? `${dupServer[1]} · ${dupServer[2]}` : rest;
    return { kind: 'mcp', name: label };
  }

  const stepType = String(step?.type || step?.stepType || '');
  if (step?.mcpTool || step?.callMcpTool || stepType.includes('MCP')) {
    const src = step?.mcpTool || step?.callMcpTool || step?.metadata?.mcpTool || args || {};
    const server = String(src.serverName ?? src.server_name ?? src.ServerName ?? '').trim();
    const tool = String(src.toolName ?? src.tool_name ?? src.ToolName ?? (name.includes('MCP') ? '' : name)).trim();
    const label = server && tool ? `${server} · ${tool}` : (tool || server || 'mcp_tool');
    return { kind: 'mcp', name: label };
  }

  return {
    kind: 'tool',
    name: name.replace(/^CORTEX_STEP_TYPE_/, '').toLowerCase(),
  };
}

export function extractUsageFromGeneratorMeta(meta) {
  if (!meta || typeof meta !== 'object') return null;
  const cm = meta.chatModel || {};
  const u = cm.usage || meta.usage || {};
  const inputTokens = toNum(u.inputTokens ?? u.input_tokens ?? u.promptTokens);
  const cacheReadTokens = toNum(u.cacheReadTokens ?? u.cache_read_tokens ?? u.cacheTokens ?? u.cachedContentTokenCount);
  const cacheWriteTokens = toNum(u.cacheCreationTokens ?? u.cacheCreationInputTokens ?? u.cache_creation_input_tokens ?? u.cacheWriteTokens);
  const outputTokens = toNum(u.outputTokens ?? u.output_tokens ?? u.candidatesTokenCount);
  const thinkingTokens = toNum(u.thinkingOutputTokens ?? u.thinking_output_tokens ?? u.thoughtsTokenCount);
  const model = String(cm.modelDisplayName || cm.model || cm.responseModel || cm.modelId || '').trim();
  const ttftSec = parseDurationSeconds(cm.timeToFirstToken ?? cm.ttft);
  const streamingSec = parseDurationSeconds(cm.streamingDuration ?? cm.totalDuration ?? cm.duration);

  const sysText = Array.isArray(cm.promptSections) && cm.promptSections.length
    ? cm.promptSections.map((p) => String(p?.content || '')).join('\n')
    : String(cm.systemPrompt || '');
  const toolsList = Array.isArray(cm.tools) ? cm.tools : [];
  const toolsChars = toolsList.length ? JSON.stringify(toolsList).length : 0;
  const timestampMs = cm.timestamp ? Date.parse(cm.timestamp) : (meta.timestamp ? Date.parse(meta.timestamp) : NaN);

  const hasAny = inputTokens > 0 || cacheReadTokens > 0 || cacheWriteTokens > 0 || outputTokens > 0 || Boolean(model);
  if (!hasAny) return null;
  return {
    inputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    outputTokens,
    thinkingTokens,
    model,
    modelRaw: String(cm.model || cm.modelId || '').trim(),
    ttftSec,
    streamingSec,
    systemChars: sysText.length,
    toolsChars,
    toolCount: toolsList.length,
    timestampMs: Number.isFinite(timestampMs) ? timestampMs : null,
    stepIndices: Array.isArray(meta.stepIndices) ? meta.stepIndices : [],
  };
}

export function resolveModelLimit(modelName, modelRaw, modelConfigs = []) {
  const needles = [modelRaw, modelName].filter(Boolean).map((s) => s.toLowerCase());
  for (const cfg of modelConfigs) {
    if (!cfg || typeof cfg !== 'object') continue;
    const max = Number(cfg.maxTokens ?? cfg.max_tokens ?? cfg.contextWindow);
    if (!Number.isFinite(max) || max <= 0) continue;
    const label = String(cfg.label || cfg.modelDisplayName || cfg.model || cfg.modelOrAlias?.model || '').toLowerCase();
    if (label && needles.some((n) => label.includes(n) || n.includes(label))) {
      return max;
    }
  }
  const lower = needles.join(' ');
  if (lower.includes('claude') || lower.includes('sonnet') || lower.includes('opus')) return 200_000;
  if (lower.includes('gpt-4') || lower.includes('o3') || lower.includes('o4')) return 200_000;
  return DEFAULT_CONTEXT_LIMIT;
}

export function estimateCostUsd({ inputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0, outputTokens = 0 }) {
  const inCost = (inputTokens / 1e6) * 1.25;
  const readCost = (cacheReadTokens / 1e6) * 0.125;
  const writeCost = (cacheWriteTokens / 1e6) * 1.56;
  const outCost = (outputTokens / 1e6) * 5.0;
  return Math.round((inCost + readCost + writeCost + outCost) * 10000) / 10000;
}

export function listLocalConversations(agDir = join(homedir(), '.gemini', 'antigravity'), limit = 15) {
  const convDir = join(agDir, 'conversations');
  if (!existsSync(convDir)) return [];
  try {
    const byId = new Map();
    for (const name of readdirSync(convDir)) {
      const m = name.match(/^([a-f\d-]{36})\.(pb|db)$/i);
      if (!m) continue;
      const full = join(convDir, name);
      try {
        const st = statSync(full);
        if (!st.isFile()) continue;
        const key = m[1].toLowerCase();
        const prev = byId.get(key);
        if (!prev || st.mtimeMs > prev.mtimeMs) {
          byId.set(key, { id: m[1], mtimeMs: st.mtimeMs, title: null });
        }
      } catch {
        // ignore stat errors
      }
    }
    return Array.from(byId.values())
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, limit);
  } catch {
    return [];
  }
}

export function buildContextSnapshot({
  connected = false,
  conversations = [],
  selectedId = null,
  generatorMetadata = [],
  steps = [],
  totalSteps = null,
  modelConfigs = [],
  diagnostic = null,
  nowMs = Date.now(),
} = {}) {
  const parsedCalls = [];
  for (const m of generatorMetadata) {
    const parsed = extractUsageFromGeneratorMeta(m);
    if (parsed) parsedCalls.push(parsed);
  }

  const latestCall = parsedCalls.length ? parsedCalls[parsedCalls.length - 1] : null;
  const activeConv = conversations.find((c) => c.id === selectedId) || conversations[0] || null;
  const title = activeConv?.title || '未命名会话';
  const model = latestCall?.model || '—';

  const latestFresh = latestCall?.inputTokens ?? 0;
  const latestCacheRead = latestCall?.cacheReadTokens ?? 0;
  const latestCacheWrite = latestCall?.cacheWriteTokens ?? 0;
  const usedTokens = latestFresh + latestCacheRead + latestCacheWrite;
  const limitTokens = resolveModelLimit(model, latestCall?.modelRaw, modelConfigs);
  const remainingTokens = Math.max(0, limitTokens - usedTokens);
  const usedPercent = limitTokens > 0 ? Math.min(100, Math.round((usedTokens / limitTokens) * 1000) / 10) : 0;

  // Cumulative session totals, compaction drops & trend series
  let sumFresh = 0;
  let sumCacheRead = 0;
  let sumCacheWrite = 0;
  let sumOutput = 0;
  let sumThinking = 0;
  let sumStreamSec = 0;
  let sumStreamOut = 0;
  let compactionDropCount = 0;
  let lastSavedTokens = 0;
  const totalsSeries = [];
  const deltasSeries = [];

  for (let i = 0; i < parsedCalls.length; i += 1) {
    const c = parsedCalls[i];
    sumFresh += c.inputTokens;
    sumCacheRead += c.cacheReadTokens;
    sumCacheWrite += c.cacheWriteTokens;
    sumOutput += c.outputTokens;
    sumThinking += c.thinkingTokens;
    if (c.streamingSec && c.streamingSec > 0 && c.outputTokens > 0) {
      sumStreamSec += c.streamingSec;
      sumStreamOut += c.outputTokens;
    }
    const callCtx = c.inputTokens + c.cacheReadTokens + c.cacheWriteTokens;
    const prevCtx = i > 0
      ? (parsedCalls[i - 1].inputTokens + parsedCalls[i - 1].cacheReadTokens + parsedCalls[i - 1].cacheWriteTokens)
      : 0;
    if (i > 0 && prevCtx >= 20_000 && callCtx < prevCtx * 0.72) {
      compactionDropCount += 1;
      lastSavedTokens = prevCtx - callCtx;
    }
    totalsSeries.push(callCtx);
    deltasSeries.push(Math.max(0, callCtx - prevCtx));
  }

  const totalSessionTokens = sumFresh + sumCacheRead + sumCacheWrite + sumOutput;
  const totalInputBase = sumFresh + sumCacheRead + sumCacheWrite;
  const cacheHitPercent = totalInputBase > 0 ? Math.round((sumCacheRead / totalInputBase) * 1000) / 10 : 0;

  const sessionCostUsd = estimateCostUsd({
    inputTokens: sumFresh,
    cacheReadTokens: sumCacheRead,
    cacheWriteTokens: sumCacheWrite,
    outputTokens: sumOutput,
  });
  const roundCostUsd = latestCall
    ? estimateCostUsd({
        inputTokens: latestCall.inputTokens,
        cacheReadTokens: latestCall.cacheReadTokens,
        cacheWriteTokens: latestCall.cacheWriteTokens,
        outputTokens: latestCall.outputTokens,
      })
    : 0;

  // Step, compaction checkpoint, file, command, Skill, MCP & Tool analysis
  let turnCount = 0;
  let toolSteps = 0;
  let checkpointSteps = 0;
  let fileSkillChars = 0;
  let historyChars = 0;
  const recentSteps = [];
  const fileEvents = [];
  const commandEvents = [];
  const skillCounts = new Map();
  const mcpCounts = new Map();
  const toolCounts = new Map();
  const seenToolCallIds = new Set();

  const recordSkill = (name) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    skillCounts.set(clean, (skillCounts.get(clean) || 0) + 1);
  };

  const recordExecution = (rawName, args = {}, step = null, callId = null) => {
    const idStr = callId ? String(callId).trim() : '';
    if (idStr) {
      if (seenToolCallIds.has(idStr)) return;
      seenToolCallIds.add(idStr);
    }
    const classified = classifyToolExecution(rawName, args, step);
    if (!classified) return;
    const targetMap = classified.kind === 'mcp' ? mcpCounts : toolCounts;
    targetMap.set(classified.name, (targetMap.get(classified.name) || 0) + 1);
  };

  for (const st of steps) {
    const type = String(st?.type || st?.stepType || '');
    let stepSkillRecorded = false;
    let duplicateToolCall = false;
    const recordStepSkill = (sk) => {
      recordSkill(sk);
      stepSkillRecorded = true;
    };

    if (type.includes('USER_INPUT')) {
      turnCount += 1;
      const userTxt = String(st?.userInput?.userResponse || st?.metadata?.text || '');
      historyChars += userTxt.length;
      for (const sk of extractSkillNamesFromText(userTxt)) recordStepSkill(sk);
    }
    if (type.includes('CHECKPOINT') || type.includes('COMPACT')) {
      checkpointSteps += 1;
    }
    if (type.includes('TOOL') || type.includes('COMMAND') || type.includes('VIEW_FILE') || type.includes('CODE')) {
      toolSteps += 1;
    }
    if (type.includes('COMMAND')) {
      const cmd = st?.runCommand?.commandLine || st?.metadata?.commandLine || '';
      if (cmd) commandEvents.push(String(cmd).slice(0, 64));
    }

    const toolCalls = st?.plannerResponse?.toolCalls || st?.toolCalls || st?.tool_calls;
    if (Array.isArray(toolCalls) && toolCalls.length) {
      for (const tc of toolCalls) {
        if (!tc?.name) continue;
        const idStr = tc.id || tc.callId ? String(tc.id || tc.callId).trim() : '';
        if (idStr && seenToolCallIds.has(idStr)) {
          duplicateToolCall = true;
          continue;
        }
        const args = parseToolArgs(tc);
        const argPath = String(
          args.Path ?? args.path ?? args.AbsolutePath ?? args.file_path ?? args.targetFile ?? ''
        );
        if (argPath) {
          for (const sk of extractSkillNamesFromText(argPath)) recordStepSkill(sk);
        }
        recordExecution(tc.name, args, st, idStr);
      }
    } else if (st?.metadata?.toolCall?.name) {
      const tc = st.metadata.toolCall;
      const idStr = tc.id || tc.callId ? String(tc.id || tc.callId).trim() : '';
      if (idStr && seenToolCallIds.has(idStr)) {
        duplicateToolCall = true;
      } else {
        const args = parseToolArgs(tc);
        const argPath = String(
          args.Path ?? args.path ?? args.AbsolutePath ?? args.file_path ?? args.targetFile ?? ''
        );
        if (argPath) {
          for (const sk of extractSkillNamesFromText(argPath)) recordStepSkill(sk);
        }
        recordExecution(tc.name, args, st, idStr);
      }
    } else {
      const shortType = type.replace(/^CORTEX_STEP_TYPE_/, '');
      if (shortType && !NON_TOOL_STEP_TYPES.has(shortType)) {
        const stepArgs = st?.mcpTool || st?.callMcpTool || st?.runCommand || st?.viewFile || st?.writeToFile || st?.readFile || st?.metadata || {};
        recordExecution(shortType, stepArgs, st, null);
      }
    }

    const pathStr = String(
      st?.metadata?.filePath ||
      st?.viewFile?.absolutePathUri ||
      st?.writeToFile?.targetFile ||
      st?.readFile?.path ||
      ''
    );
    if (pathStr) {
      if (!stepSkillRecorded && !duplicateToolCall) {
        for (const sk of extractSkillNamesFromText(pathStr)) recordStepSkill(sk);
      }
      const base = pathStr.split(/[\\/]/).pop();
      if (base && (type.includes('FILE') || type.includes('WRITE') || type.includes('EDIT'))) {
        fileEvents.push(base);
      }
      fileSkillChars += Math.max(400, Number(st?.metadata?.byteLength || st?.metadata?.contentLength || 1200));
    } else if (!stepSkillRecorded && !duplicateToolCall && !(Array.isArray(toolCalls) && toolCalls.length) && st && typeof st === 'object') {
      // Fallback scan for SKILL.md references inside tool args / planner calls
      try {
        const raw = JSON.stringify(st);
        if (raw.includes('SKILL.md') || raw.includes('skill.md')) {
          for (const sk of extractSkillNamesFromText(raw)) recordStepSkill(sk);
        }
      } catch {
        // ignore serialization errors
      }
    }
    if (type.includes('PLANNER') || type.includes('ASSISTANT')) {
      historyChars += Number(st?.metadata?.contentLength || 800);
    }
    if (type) {
      recentSteps.push({
        type: type.replace(/^CORTEX_STEP_TYPE_/, ''),
        status: String(st?.status || '').replace(/^CORTEX_STEP_STATUS_/, ''),
      });
    }
  }
  if (turnCount === 0 && parsedCalls.length > 0) turnCount = Math.max(1, Math.ceil(parsedCalls.length / 2));

  const toSortedList = (map) => Array.from(map.entries())
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

  const skills = toSortedList(skillCounts);
  const mcps = toSortedList(mcpCounts);
  const tools = toSortedList(toolCounts);

  // Compaction & threshold warning
  const compactionCount = Math.max(checkpointSteps, compactionDropCount);
  const thresholdState = usedPercent >= 90 ? 'crit' : usedPercent >= 75 ? 'warn' : 'normal';
  const warnLabel = thresholdState === 'crit'
    ? '临近压缩'
    : thresholdState === 'warn'
      ? '高占用'
      : 'LS 直连';

  // Context Anatomy (System / Tool Defs / Files & Skills / History)
  const refMeta = [...parsedCalls].reverse().find((c) => c.systemChars > 0 || c.toolsChars > 0) || latestCall;
  const rawSystemTok = estimateTokensFromChars(refMeta?.systemChars || 0);
  const rawToolDefTok = estimateTokensFromChars(refMeta?.toolsChars || 0);
  const rawFileSkillTok = estimateTokensFromChars(fileSkillChars);
  let systemTokens = rawSystemTok;
  let toolDefTokens = rawToolDefTok;
  let fileSkillTokens = rawFileSkillTok;
  let historyTokens = 0;

  if (usedTokens > 0) {
    if (systemTokens === 0 && toolDefTokens === 0) {
      // Fallback proportional estimate when LS omits promptSections/tools on includeMessages:false
      systemTokens = Math.min(Math.round(usedTokens * 0.12), 14_000);
      toolDefTokens = Math.min(Math.round(usedTokens * 0.16), 22_000);
    }
    const fixed = systemTokens + toolDefTokens;
    const rem = Math.max(0, usedTokens - fixed);
    fileSkillTokens = Math.min(Math.round(rem * 0.45), Math.max(rawFileSkillTok, Math.round(rem * (fileEvents.length || skills.length ? 0.25 : 0.08))));
    historyTokens = Math.max(0, rem - fileSkillTokens);
  }
  const anatTotal = Math.max(1, systemTokens + toolDefTokens + fileSkillTokens + historyTokens);
  const systemPct = usedTokens > 0 ? Math.round((systemTokens / anatTotal) * 100) : 0;
  const toolDefPct = usedTokens > 0 ? Math.round((toolDefTokens / anatTotal) * 100) : 0;
  const fileSkillPct = usedTokens > 0 ? Math.round((fileSkillTokens / anatTotal) * 100) : 0;
  const historyPct = usedTokens > 0 ? Math.max(0, 100 - systemPct - toolDefPct - fileSkillPct) : 0;

  // Composition ratios inside usedTokens (100% sub-track)
  const toolRatio = usedTokens > 0 && toolSteps > 0 ? Math.min(20, Math.round((toolSteps / Math.max(1, steps.length)) * 30)) : 0;
  const nonTool = Math.max(0, 100 - toolRatio);
  const compDenom = Math.max(1, latestCacheRead + latestFresh + latestCacheWrite);
  const cacheReadPct = usedTokens > 0 ? Math.round((latestCacheRead / compDenom) * nonTool) : 0;
  const freshPct = usedTokens > 0 ? Math.round((latestFresh / compDenom) * nonTool) : 0;
  const cacheWritePct = usedTokens > 0 ? Math.max(0, nonTool - cacheReadPct - freshPct) : 0;

  // Speed & Burn Rate
  const avgTokPerSec = sumStreamSec > 0 ? Math.round((sumStreamOut / sumStreamSec) * 10) / 10 : null;
  const roundTokPerSec =
    latestCall?.streamingSec && latestCall.streamingSec > 0 && latestCall.outputTokens > 0
      ? Math.round((latestCall.outputTokens / latestCall.streamingSec) * 10) / 10
      : null;

  const avgDeltaPerCall = deltasSeries.length > 1
    ? Math.round(deltasSeries.slice(1).reduce((a, b) => a + b, 0) / (deltasSeries.length - 1))
    : (deltasSeries[0] || 0);
  const estTurnsLeft = avgDeltaPerCall > 0 ? Math.max(1, Math.floor(remainingTokens / avgDeltaPerCall)) : null;

  const thinkRatio = sumOutput > 0 && sumThinking > 0 ? Math.min(45, Math.round((sumThinking / (sumOutput + sumThinking)) * 100)) : 20;
  const toolTimeRatio = toolSteps > 0 ? Math.min(30, Math.round((toolSteps / Math.max(1, steps.length)) * 40)) : 15;
  const genRatio = Math.max(10, 100 - thinkRatio - toolTimeRatio);

  return {
    observedAtMs: nowMs,
    connected,
    diagnostic,
    conversations,
    selectedId: activeConv?.id || selectedId || null,
    title,
    model,
    turnCount,
    stepCount: totalSteps ?? steps.length,
    context: {
      usedTokens,
      limitTokens,
      remainingTokens,
      usedPercent,
      cacheReadPct,
      freshPct,
      cacheWritePct,
      toolPct: usedTokens > 0 ? toolRatio : 0,
      cacheHitPercent,
      totalSessionTokens,
      sessionCostUsd,
      roundCostUsd,
    },
    compaction: {
      count: compactionCount,
      lastSavedTokens,
      thresholdState,
      warnLabel,
    },
    anatomy: {
      systemTokens,
      toolDefTokens,
      historyTokens,
      fileSkillTokens,
      systemPct,
      toolDefPct,
      historyPct,
      fileSkillPct,
      toolCount: refMeta?.toolCount || 0,
    },
    burnRate: {
      avgDeltaPerCall,
      estTurnsLeft,
    },
    skills,
    mcps,
    tools,
    tokenBreakdown: {
      cacheRead: sumCacheRead,
      freshInput: sumFresh,
      cacheWrite: sumCacheWrite,
      output: sumOutput,
      total: totalSessionTokens,
      roundCostUsd,
    },
    speed: {
      avgTokPerSec,
      roundTokPerSec,
      ttftSec: latestCall?.ttftSec ?? null,
      roundOutputTokens: latestCall?.outputTokens ?? 0,
      stageRatios: { thinking: thinkRatio, generation: genRatio, tools: toolTimeRatio },
      statusLabel: roundTokPerSec ? (roundTokPerSec >= 40 ? '正常' : '偏慢') : '待生成',
    },
    trend: {
      totals: totalsSeries.slice(-16),
      deltas: deltasSeries.slice(-16),
    },
    drawer: {
      recentSteps: recentSteps.slice(-6).reverse(),
      fileEvents: Array.from(new Set(fileEvents)).slice(-5),
      commandEvents: commandEvents.slice(-4),
    },
  };
}

export class ContextProbeService {
  constructor() {
    this.cachedSnapshot = null;
    this.lastAtMs = 0;
    this.lastConvId = null;
    this.cachedModelConfigs = [];
    this.lastConfigsAtMs = 0;
  }

  async callLs(hub, method, body = {}) {
    const res = await fetch(`http://${hub.address}/exa.language_server_pb.LanguageServerService/${method}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-codeium-csrf-token': hub.csrfToken,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) throw new Error(`LS HTTP ${res.status}`);
    return res.json();
  }

  async fetchAllSteps(hub, cascadeId, totalSteps = null) {
    const all = [];
    let offset = 0;
    for (let page = 0; page < 20; page += 1) {
      const res = await this.callLs(hub, 'GetCascadeTrajectorySteps', {
        cascadeId,
        stepOffset: offset,
        trajectoryVerbosity: 3,
      }).catch(() => ({ steps: [] }));
      const batch = Array.isArray(res?.steps) ? res.steps : [];
      if (!batch.length) break;
      all.push(...batch);
      offset += batch.length;
      if (totalSteps && all.length >= totalSteps) break;
      if (all.length >= 2000) break;
    }
    return all;
  }

  async snapshot({ conversationId = null, manual = false } = {}) {
    const nowMs = Date.now();
    const cooldown = manual ? MANUAL_COOLDOWN_MS : AUTO_COOLDOWN_MS;
    if (
      this.cachedSnapshot &&
      this.lastConvId === (conversationId || this.cachedSnapshot.selectedId) &&
      nowMs - this.lastAtMs < cooldown
    ) {
      return this.cachedSnapshot;
    }

    const hubs = discoverLocalHubs();
    const localConvs = listLocalConversations();
    if (!hubs.length) {
      return buildContextSnapshot({
        connected: false,
        conversations: localConvs,
        selectedId: conversationId || localConvs[0]?.id || null,
        diagnostic: { code: 'QCB-230', message: '未检测到本地 Antigravity 运行时' },
        nowMs,
      });
    }

    let lastErr = { code: 'QCB-248', message: '无法连接本地 Language Server' };
    for (const hub of hubs) {
      try {
        const trajRes = await this.callLs(hub, 'GetAllCascadeTrajectories', {});
        const summaries = trajRes?.trajectorySummaries || {};
        const byId = new Map(localConvs.map((c) => [c.id.toLowerCase(), { ...c }]));
        for (const [id, info] of Object.entries(summaries)) {
          if (!UUID_RE.test(id)) continue;
          const key = id.toLowerCase();
          const title = typeof info?.summary === 'string' && info.summary.trim() ? info.summary.trim() : null;
          const modMs = info?.lastModifiedTime ? Date.parse(info.lastModifiedTime) : NaN;
          const stepCount = Number(info?.stepCount ?? 0) || null;
          if (byId.has(key)) {
            const row = byId.get(key);
            if (title) row.title = title;
            if (Number.isFinite(modMs) && modMs > row.mtimeMs) row.mtimeMs = modMs;
            if (stepCount) row.stepCount = stepCount;
          } else {
            byId.set(key, { id, title, mtimeMs: Number.isFinite(modMs) ? modMs : 0, stepCount });
          }
        }
        const conversations = Array.from(byId.values())
          .sort((a, b) => b.mtimeMs - a.mtimeMs)
          .slice(0, 15);

        if (nowMs - this.lastConfigsAtMs > MODEL_CONFIG_TTL_MS || !this.cachedModelConfigs.length) {
          try {
            const statusRes = await this.callLs(hub, 'GetUserStatus', {});
            const cfgs = statusRes?.userStatus?.cascadeModelConfigs || statusRes?.cascadeModelConfigs || [];
            if (Array.isArray(cfgs) && cfgs.length) {
              this.cachedModelConfigs = cfgs;
              this.lastConfigsAtMs = nowMs;
            }
          } catch {
            // non-fatal
          }
        }

        const targetId = conversationId && UUID_RE.test(conversationId)
          ? conversationId
          : conversations[0]?.id || null;

        let generatorMetadata = [];
        let steps = [];
        const totalSteps = conversations.find((c) => c.id === targetId)?.stepCount ?? null;

        if (targetId) {
          const [gmRes, allSteps] = await Promise.all([
            this.callLs(hub, 'GetCascadeTrajectoryGeneratorMetadata', {
              cascadeId: targetId,
              generatorMetadataOffset: 0,
              includeMessages: false,
            }).catch(() => ({ generatorMetadata: [] })),
            this.fetchAllSteps(hub, targetId, totalSteps),
          ]);
          generatorMetadata = Array.isArray(gmRes?.generatorMetadata) ? gmRes.generatorMetadata : [];
          steps = allSteps;
        }

        const snap = buildContextSnapshot({
          connected: true,
          conversations,
          selectedId: targetId,
          generatorMetadata,
          steps,
          totalSteps,
          modelConfigs: this.cachedModelConfigs,
          diagnostic: null,
          nowMs,
        });
        this.cachedSnapshot = snap;
        this.lastAtMs = nowMs;
        this.lastConvId = targetId;
        return snap;
      } catch (err) {
        lastErr = { code: 'QCB-248', message: err?.message || '读取上下文失败' };
      }
    }

    if (this.cachedSnapshot) {
      return { ...this.cachedSnapshot, connected: false, diagnostic: lastErr, observedAtMs: nowMs };
    }
    return buildContextSnapshot({
      connected: false,
      conversations: localConvs,
      selectedId: conversationId || localConvs[0]?.id || null,
      diagnostic: lastErr,
      nowMs,
    });
  }
}
