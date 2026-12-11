import type { VercelRequest, VercelResponse } from '@vercel/node';
import { isBackendConfigured } from './_lib/sheets.js';

export default function handler(req: VercelRequest, res: VercelResponse): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    res.status(405).json({ ok: false });
    return;
  }

  res.status(200).json({
    ok: true,
    configured: isBackendConfigured(),
  });
}
