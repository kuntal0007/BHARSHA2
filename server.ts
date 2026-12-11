import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { checkRateLimit, getClientIp } from './api/_lib/rateLimit.js';
import { isBackendConfigured, SheetIntegrationError, searchCitizenRecords } from './api/_lib/sheets.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const PORT = Number(process.env.PORT) || 3000;

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '16kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      configured: isBackendConfigured(),
    });
  });

  app.all('/api/search', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      res.status(405).json({
        error: 'METHOD_NOT_ALLOWED',
        message: 'Method not allowed.',
      });
      return;
    }

    const clientIp = getClientIp(req.headers as Record<string, string | string[] | undefined>, req.ip);
    const rateLimit = checkRateLimit(`search:${clientIp}`);
    res.setHeader('X-RateLimit-Remaining', String(rateLimit.remaining));

    if (!rateLimit.allowed) {
      res.setHeader('Retry-After', String(rateLimit.retryAfterSeconds));
      res.status(429).json({
        error: 'RATE_LIMITED',
        message: `Too many searches. Please wait ${rateLimit.retryAfterSeconds} seconds and try again.`,
      });
      return;
    }

    const rawQuery =
      req.method === 'GET'
        ? typeof req.query.q === 'string'
          ? req.query.q
          : ''
        : typeof req.body === 'object' && req.body !== null
          ? (req.body as { query?: unknown }).query
          : '';

    try {
      const payload = await searchCitizenRecords(rawQuery);
      res.status(200).json(payload);
    } catch (err) {
      if (err instanceof SheetIntegrationError) {
        if (err.statusCode === 400) {
          res.status(400).json({
            error: err.code,
            message: err.message,
          });
          return;
        }

        console.error(`[Search API] Integration error (${err.code}): ${err.message}`);
        res.status(err.statusCode).json({
          error: err.code,
          message: 'Unable to retrieve information. Please try again later.',
        });
        return;
      }

      console.error('[Search API] Unexpected error:', err);
      res.status(500).json({
        error: 'INTERNAL_ERROR',
        message: 'Unable to retrieve information. Please try again later.',
      });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
