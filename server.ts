import http from 'node:http';
import path from 'node:path';
import dns from 'node:dns/promises';
import express from 'express';
import { WebSocketServer } from 'ws';
import { createServer as createViteServer } from 'vite';
import { BrowserSession, resolveChromiumExecutable } from './server/browserSession';
import { getStoredDownloadArtifact } from './server/downloadsStore';
import { isBlockedIp, normalizeAndValidateUrl } from './server/urlGuard';

const PORT = Number(process.env.PORT) || 3000;

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.use('/api', (_req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    next();
  });

  app.get('/api/health', (_req, res) => {
    let chromiumPath = '';
    try {
      chromiumPath = resolveChromiumExecutable();
    } catch {
      chromiumPath = 'unavailable';
    }
    res.json({
      ok: true,
      service: 'sigmator-vm',
      chromiumPath,
      graphicsAccelerationDefault: true,
      webAudeer: true,
    });
  });

  // Real DNS-over-HTTPS (Google DNS API) + Node DNS resolver for Network & GPU inspector
  app.get('/api/dns', async (req, res) => {
    const rawDomain = typeof req.query.domain === 'string' ? req.query.domain : '';
    const check = normalizeAndValidateUrl(rawDomain);
    if (!check.valid || !check.hostname) {
      res.status(400).json({ error: check.error || 'Invalid domain' });
      return;
    }

    const hostname = check.hostname;
    try {
      const dohResp = await fetch(
        `https://dns.google/resolve?name=${encodeURIComponent(hostname)}&type=A`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (dohResp.ok) {
        const json = (await dohResp.json()) as {
          Answer?: Array<{ name: string; type: number; TTL: number; data: string }>;
        };
        const answers = json.Answer || [];
        const ips = answers
          .filter((a) => a.type === 1 && !isBlockedIp(a.data))
          .map((a) => a.data);
        const cnameRecord = answers.find((a) => a.type === 5);
        const minTtl = answers.length > 0 ? Math.min(...answers.map((a) => a.TTL)) : null;

        res.json({
          domain: hostname,
          ips,
          cname: cnameRecord ? cnameRecord.data.replace(/\.$/, '') : null,
          ttl: minTtl,
          provider: 'Google Public DNS (DoH)',
          resolvedAt: new Date().toISOString(),
        });
        return;
      }
    } catch {
      // Fallback to system DNS resolver
    }

    try {
      const records = await dns.lookup(hostname, { all: true });
      const ips = records.map((r) => r.address).filter((ip) => !isBlockedIp(ip));
      res.json({
        domain: hostname,
        ips,
        cname: null,
        ttl: null,
        provider: 'System DNS',
        resolvedAt: new Date().toISOString(),
      });
    } catch {
      res.status(502).json({ error: `Unable to resolve DNS for ${hostname}` });
    }
  });

  app.get('/api/downloads/:id', (req, res) => {
    const artifact = getStoredDownloadArtifact(String(req.params.id || ''));
    if (!artifact) {
      res.status(404).json({ error: 'Downloaded file not found or expired from VM cache.' });
      return;
    }
    const safeFilename = artifact.filename.replace(/["\\]/g, '_');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', artifact.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.sendFile(artifact.diskPath);
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/emulator' });

  wss.on('connection', (ws) => {
    const session = new BrowserSession(ws);
    const initPromise = session.init().catch((err) => {
      if (ws.readyState === 1) {
        ws.send(
          JSON.stringify({
            type: 'error',
            error: err instanceof Error ? err.message : 'Failed to initialize Chromium VM.',
          })
        );
      }
      ws.close();
      return null;
    });

    ws.on('message', async (raw, isBinary) => {
      if (isBinary) return;
      await initPromise;
      try {
        const msg = JSON.parse(raw.toString());
        switch (msg.type) {
          case 'navigate':
            await session.navigate(String(msg.url || ''));
            break;
          case 'back':
            await session.goBack();
            break;
          case 'forward':
            await session.goForward();
            break;
          case 'reload':
            await session.reload();
            break;
          case 'goHome':
            await session.goHome();
            break;
          case 'mouse':
            await session.dispatchMouse(msg);
            break;
          case 'contextInspect':
            await session.inspectContextTarget(Number(msg.x) || 0, Number(msg.y) || 0);
            break;
          case 'saveToLambdafiles':
            await session.saveToLambdafiles(
              String(msg.url || ''),
              typeof msg.filename === 'string' ? msg.filename : undefined
            );
            break;
          case 'wheel':
            await session.dispatchWheel(msg);
            break;
          case 'key':
            await session.dispatchKey(msg);
            break;
          case 'paste':
            await session.insertText(String(msg.text || ''));
            break;
          case 'copySelection':
            await session.copySelection();
            break;
          case 'fileChooserAccept':
            await session.acceptFileChooser(msg);
            break;
          case 'fileChooserCancel':
            await session.cancelFileChooser();
            break;
          case 'importToLambdafiles':
            await session.importFileToLambdafiles(msg);
            break;
          case 'updateSettings':
            await session.updateSettings(msg.settings);
            break;
          case 'pointerLock':
            await session.setPointerLock(Boolean(msg.enabled));
            break;
          case 'resetVm':
            await session.resetVm();
            break;
          default:
            break;
        }
      } catch {
        // Ignore malformed control packet
      }
    });

    ws.on('close', () => {
      void session.close();
    });

    ws.on('error', () => {
      void session.close();
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Sigmator server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
