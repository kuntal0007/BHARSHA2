import type { VercelRequest, VercelResponse } from '@vercel/node';
import { checkRateLimit, getClientIp } from './_lib/rateLimit.js';
import { SheetIntegrationError, searchCitizenRecords } from './_lib/sheets.js';

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    res.status(405).json({
      error: 'METHOD_NOT_ALLOWED',
      message: 'Method not allowed.',
    });
    return;
  }

  const clientIp = getClientIp(req.headers as Record<string, string | string[] | undefined>, req.socket?.remoteAddress);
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
      ? typeof req.query?.q === 'string'
        ? req.query.q
        : Array.isArray(req.query?.q)
          ? req.query.q[0]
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
}
