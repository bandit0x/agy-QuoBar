import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SidecarApp, Response } from 'sidecar_sdk';
import { QuotaProbeService, writeWebQuotaFile } from './quota-probe.mjs';
import { ContextProbeService } from './context-probe.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const BRIDGE_PORT = 47621;

const STATIC = {
  '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'application/javascript; charset=utf-8'],
  '/gemini-fluid-physics.js': ['gemini-fluid-physics.js', 'application/javascript; charset=utf-8'],
  '/twin-glass.js': ['twin-glass.js', 'application/javascript; charset=utf-8'],
  '/twin-glass-standard.webp': ['twin-glass-standard.webp', 'image/webp'],
  '/twin-glass-narrow.webp': ['twin-glass-narrow.webp', 'image/webp'],
  '/twin-glass-cavity.webp': ['twin-glass-cavity.webp', 'image/webp'],
  '/twin-glass-reflections.webp': ['twin-glass-reflections.webp', 'image/webp'],
  '/twin-glass-waterline.webp': ['twin-glass-waterline.webp', 'image/webp'],
  '/twin-glass-shell.webp': ['twin-glass-shell.webp', 'image/webp'],
  '/twin-glass-housing.webp': ['twin-glass-housing.webp', 'image/webp'],
  '/twin-glass-footer.webp': ['twin-glass-footer.webp', 'image/webp'],
  '/twin-glass-steel.webp': ['twin-glass-steel.webp', 'image/webp'],
  '/twin-glass-steel-narrow.webp': ['twin-glass-steel-narrow.webp', 'image/webp'],
  '/twin-glass-label-panel.webp': ['twin-glass-label-panel.webp', 'image/webp'],
  '/twin-glass-plaque.webp': ['twin-glass-plaque.webp', 'image/webp'],
  '/twin-glass-plaque-narrow.webp': ['twin-glass-plaque-narrow.webp', 'image/webp'],
};

const probeService = new QuotaProbeService();
const contextProbeService = new ContextProbeService();

// Local loopback receiver for the lightweight Gemini Web Chrome extension
const bridgeServer = createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, service: 'quobar-bridge' }));
    return;
  }

  if (req.method === 'POST' && req.url === '/web-quota') {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= 16_384) chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf-8'));
        const result = writeWebQuotaFile(body);
        res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, code: 'QGM-215', message: 'Invalid JSON payload' }));
      }
    });
    return;
  }

  res.writeHead(404, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ ok: false, message: 'Not found' }));
});

bridgeServer.on('error', (err) => {
  console.warn(`[QuoBar] Web bridge port ${BRIDGE_PORT} unavailable:`, err?.code || err?.message);
});
bridgeServer.listen(BRIDGE_PORT, '127.0.0.1');

const app = new SidecarApp();

app.page('/', () => readFileSync(join(__dirname, 'index.html'), 'utf-8'));

for (const [route, [file, contentType]] of Object.entries(STATIC)) {
  app.api(route, () => new Response(readFileSync(join(__dirname, file)), { contentType }), 'GET');
}

app.api('/api/quota', async (data) => {
  const manual = data?.manual === '1' || data?.manual === 'true';
  return probeService.snapshot(manual);
}, 'GET');

app.api('/api/context', async (data) => {
  const manual = data?.manual === '1' || data?.manual === 'true';
  const conversationId = typeof data?.conversationId === 'string' && data.conversationId.trim() ? data.conversationId.trim() : null;
  return contextProbeService.snapshot({ conversationId, manual });
}, 'GET');

app.api('/api/open-web-usage', async () => {
  return new Promise((resolve) => {
    execFile('open', ['https://gemini.google.com/usage'], (err) => {
      if (err) {
        resolve({ ok: false, code: 'QGM-216', message: '无法在默认浏览器打开 gemini.google.com/usage' });
      } else {
        resolve({ ok: true });
      }
    });
  });
}, 'POST');

app.run();
