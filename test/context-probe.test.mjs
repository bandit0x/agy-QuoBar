import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDurationSeconds,
  extractUsageFromGeneratorMeta,
  extractSkillNamesFromText,
  classifyToolExecution,
  resolveModelLimit,
  buildContextSnapshot,
} from '../sidecars/quobar/context-probe.mjs';

test('parseDurationSeconds handles protobuf strings, ms, numbers and objects', () => {
  assert.equal(parseDurationSeconds('0.62s'), 0.62);
  assert.equal(parseDurationSeconds('450ms'), 0.45);
  assert.equal(parseDurationSeconds(1.25), 1.25);
  assert.equal(parseDurationSeconds({ seconds: 2, nanos: 500_000_000 }), 2.5);
  assert.equal(parseDurationSeconds('bad'), null);
});

test('extractUsageFromGeneratorMeta extracts token usage and timing', () => {
  const parsed = extractUsageFromGeneratorMeta({
    chatModel: {
      modelDisplayName: 'Gemini 4 Neon',
      model: 'gemini-4-neon',
      usage: {
        inputTokens: 12000,
        cacheReadTokens: 48000,
        cacheCreationTokens: 8400,
        outputTokens: 1800,
        thinkingOutputTokens: 400,
      },
      timeToFirstToken: '0.62s',
      streamingDuration: '16.07s',
    },
  });
  assert.ok(parsed);
  assert.equal(parsed.model, 'Gemini 4 Neon');
  assert.equal(parsed.inputTokens, 12000);
  assert.equal(parsed.cacheReadTokens, 48000);
  assert.equal(parsed.cacheWriteTokens, 8400);
  assert.equal(parsed.outputTokens, 1800);
  assert.equal(parsed.ttftSec, 0.62);
  assert.equal(parsed.streamingSec, 16.07);
});

test('resolveModelLimit uses cascadeModelConfigs when present and falls back by family', () => {
  const cfgs = [{ label: 'Gemini 4 Neon', maxTokens: 1_048_576 }];
  assert.equal(resolveModelLimit('Gemini 4 Neon', 'gemini-4-neon', cfgs), 1_048_576);
  assert.equal(resolveModelLimit('Claude Sonnet 4', 'claude-sonnet-4', []), 200_000);
  assert.equal(resolveModelLimit('Unknown Model', '', []), 1_000_000);
});

test('buildContextSnapshot aggregates context occupancy, breakdown, speed and trend', () => {
  const snap = buildContextSnapshot({
    connected: true,
    conversations: [{ id: '11111111-1111-1111-1111-111111111111', title: '测试会话', mtimeMs: 1000 }],
    selectedId: '11111111-1111-1111-1111-111111111111',
    generatorMetadata: [
      {
        chatModel: {
          modelDisplayName: 'Gemini 4 Neon',
          usage: { inputTokens: 10000, cacheReadTokens: 20000, cacheCreationTokens: 5000, outputTokens: 1000 },
          timeToFirstToken: '0.5s',
          streamingDuration: '10s',
        },
      },
      {
        chatModel: {
          modelDisplayName: 'Gemini 4 Neon',
          usage: { inputTokens: 15000, cacheReadTokens: 45000, cacheCreationTokens: 8400, outputTokens: 2000 },
          timeToFirstToken: '0.6s',
          streamingDuration: '20s',
        },
      },
    ],
    steps: [
      { type: 'CORTEX_STEP_TYPE_USER_INPUT', status: 'CORTEX_STEP_STATUS_DONE' },
      { type: 'CORTEX_STEP_TYPE_RUN_COMMAND', status: 'CORTEX_STEP_STATUS_DONE', runCommand: { commandLine: 'npm test' } },
    ],
    modelConfigs: [{ label: 'Gemini 4 Neon', maxTokens: 1_000_000 }],
    nowMs: 123456,
  });

  assert.equal(snap.connected, true);
  assert.equal(snap.title, '测试会话');
  assert.equal(snap.context.usedTokens, 68_400);
  assert.equal(snap.context.usedPercent, 6.8);
  assert.equal(snap.context.remainingTokens, 931_600);
  assert.equal(snap.tokenBreakdown.output, 3000);
  assert.equal(snap.speed.avgTokPerSec, 100);
  assert.equal(snap.speed.roundTokPerSec, 100);
  assert.deepEqual(snap.trend.totals, [35000, 68400]);
  assert.deepEqual(snap.trend.deltas, [35000, 33400]);
  assert.deepEqual(snap.drawer.commandEvents, ['npm test']);
});

test('extractSkillNamesFromText and buildContextSnapshot detect skills, compaction and anatomy', () => {
  assert.deepEqual(
    extractSkillNamesFromText('/Users/Admin/.agents/skills/taste-skill/SKILL.md and context-viewer/SKILL.md'),
    ['taste-skill', 'context-viewer']
  );

  const snap = buildContextSnapshot({
    connected: true,
    conversations: [{ id: '22222222-2222-2222-2222-222222222222', title: '压缩与Skill测试', mtimeMs: 2000 }],
    selectedId: '22222222-2222-2222-2222-222222222222',
    generatorMetadata: [
      { chatModel: { modelDisplayName: 'Claude Sonnet 4', usage: { inputTokens: 40000, cacheReadTokens: 120000, outputTokens: 1000 } } },
      { chatModel: { modelDisplayName: 'Claude Sonnet 4', usage: { inputTokens: 10000, cacheReadTokens: 50000, outputTokens: 1000 } } },
      { chatModel: { modelDisplayName: 'Claude Sonnet 4', usage: { inputTokens: 20000, cacheReadTokens: 136000, outputTokens: 1200 } } },
    ],
    steps: [
      { type: 'CORTEX_STEP_TYPE_CHECKPOINT', status: 'CORTEX_STEP_STATUS_DONE' },
      { type: 'CORTEX_STEP_TYPE_VIEW_FILE', metadata: { filePath: '/Users/Admin/.agents/skills/impeccable/SKILL.md', byteLength: 8000 } },
      { type: 'CORTEX_STEP_TYPE_VIEW_FILE', metadata: { filePath: '/Users/Admin/.agents/skills/impeccable/SKILL.md', byteLength: 8000 } },
    ],
    modelConfigs: [{ label: 'Claude Sonnet 4', maxTokens: 200_000 }],
  });

  assert.equal(snap.compaction.count, 1);
  assert.equal(snap.compaction.lastSavedTokens, 100_000);
  assert.equal(snap.compaction.thresholdState, 'warn');
  assert.equal(snap.compaction.warnLabel, '高占用');
  assert.deepEqual(snap.skills, [{ name: 'impeccable', count: 2 }]);
  assert.deepEqual(snap.tools, [{ name: 'view_file', count: 2 }]);
  assert.deepEqual(snap.mcps, []);
  assert.equal(snap.anatomy.systemPct + snap.anatomy.toolDefPct + snap.anatomy.fileSkillPct + snap.anatomy.historyPct, 100);
});

test('classifyToolExecution and buildContextSnapshot count skills, MCPs and tools without double counting', () => {
  assert.deepEqual(
    classifyToolExecution('mcp_figma_figma_get_design_context'),
    { kind: 'mcp', name: 'figma · get_design_context' }
  );
  assert.deepEqual(
    classifyToolExecution('call_mcp_tool', { ServerName: 'canva_canva', ToolName: 'edit-design' }),
    { kind: 'mcp', name: 'canva_canva · edit-design' }
  );
  assert.deepEqual(
    classifyToolExecution('read_file'),
    { kind: 'tool', name: 'read_file' }
  );

  const snap = buildContextSnapshot({
    connected: true,
    conversations: [{ id: '33333333-3333-3333-3333-333333333333', title: '工具统计测试', mtimeMs: 3000 }],
    selectedId: '33333333-3333-3333-3333-333333333333',
    steps: [
      {
        type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
        plannerResponse: {
          toolCalls: [
            { id: 'c1', name: 'read_file', argumentsJson: JSON.stringify({ Path: 'C:/skills/ponytail/SKILL.md' }) },
            { id: 'c2', name: 'read_file', argumentsJson: JSON.stringify({ Path: 'src/app.js' }) },
            { id: 'c3', name: 'mcp_agy-fast_fast_batch_search', argumentsJson: '{}' },
            { id: 'c4', name: 'call_mcp_tool', argumentsJson: JSON.stringify({ ServerName: 'figma_figma', ToolName: 'get_screenshot' }) },
          ],
        },
      },
      // Duplicate callId from execution step should not double count
      {
        type: 'CORTEX_STEP_TYPE_VIEW_FILE',
        metadata: { toolCall: { id: 'c1', name: 'read_file' }, filePath: 'C:/skills/ponytail/SKILL.md' },
      },
      {
        type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
        runCommand: { commandLine: 'npm test' },
      },
    ],
  });

  assert.deepEqual(snap.skills, [{ name: 'ponytail', count: 1 }]);
  assert.deepEqual(snap.mcps, [
    { name: 'agy-fast_fast_batch_search', count: 1 },
    { name: 'figma_figma · get_screenshot', count: 1 },
  ]);
  assert.deepEqual(snap.tools, [
    { name: 'read_file', count: 2 },
    { name: 'run_command', count: 1 },
  ]);
});
