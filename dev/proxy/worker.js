/**
 * Optional Zero-Download Edge Proxy (Cloudflare Worker Template)
 * Keeps your API key in env.API_KEY, enforces CORS + basic per-IP rate limiting,
 * and streams OpenAI-compatible SSE directly to JIT-genUI.
 *
 * Deploy in one command:
 *   npx wrangler secret put API_KEY
 *   npx wrangler deploy dev/proxy/worker.js --name jit-genui-proxy --compatibility-date 2026-01-01
 */

const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT = 20;
const ipHits = new Map();

function corsHeaders(origin, allowed) {
  const allow = allowed === '*' ? '*' : (allowed.split(',').map((s) => s.trim()).includes(origin) ? origin : '');
  return {
    'Access-Control-Allow-Origin': allow || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function isRateLimited(ip) {
  const now = Date.now();
  const entry = ipHits.get(ip) || { count: 0, resetAt: now + RATE_WINDOW_MS };
  if (now > entry.resetAt) { entry.count = 0; entry.resetAt = now + RATE_WINDOW_MS; }
  entry.count += 1;
  ipHits.set(ip, entry);
  return entry.count > RATE_LIMIT;
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request.headers.get('Origin') || '', env.ALLOWED_ORIGINS || '*');
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405, headers: cors });

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (isRateLimited(ip)) return new Response('Too Many Requests', { status: 429, headers: cors });
    if (!env.API_KEY) return new Response('Missing env.API_KEY', { status: 500, headers: cors });

    const upstreamUrl = env.UPSTREAM_URL || 'https://api.openai.com/v1/chat/completions';
    const body = await request.json();
    const payload = {
      model: env.DEFAULT_MODEL || body.model || 'gpt-4o-mini',
      stream: true,
      temperature: Number.isFinite(body.temperature) ? body.temperature : 0.7,
      messages: Array.isArray(body.messages) ? body.messages : [],
    };

    const upstream = await fetch(upstreamUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.API_KEY}` },
      body: JSON.stringify(payload),
    });

    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        ...cors,
        'Content-Type': upstream.headers.get('Content-Type') || 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  },
};
