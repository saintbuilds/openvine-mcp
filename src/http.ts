// OPENVINE MCP server — Vercel serverless entry (Streamable HTTP).
//
// Serves the same server as the stdio entry (src/server.ts) at POST /mcp
// via the official SDK v2 stateless handler (createMcpHandler): one fresh
// server instance per request, no sessions, no auth in v1 (public
// read-only data).
//
// Vercel calls this file with Node (req, res); the SDK handler speaks the
// web-standard fetch face, so this file adapts between the two: read the
// Node body, build a web Request, call handler.fetch, stream the web
// Response back onto res. No framework is assumed, so the same file also
// works under any plain Node serverless runtime.
import { createMcpHandler } from '@modelcontextprotocol/server';
import { createHash } from 'node:crypto';
import { createServer } from './server.js';

// Anonymous usage counter: on initialize / tools/call, send one event to
// the openvine-mcp-stats Worker (Cloudflare KV). Visitor is a daily-rotating
// salted hash of IP + user-agent; no raw IP or personal data leaves here.
const STATS_URL =
  process.env.MCP_STATS_URL ?? 'https://openvine-mcp-stats.saintbuilds.workers.dev/event';

async function countUsage(body: Buffer, headers: Record<string, string>): Promise<void> {
  const sends: Promise<unknown>[] = [];
  try {
    const msg = JSON.parse(body.toString('utf8'));
    const items = Array.isArray(msg) ? msg : [msg];
    for (const item of items) {
      if (item?.method !== 'initialize' && item?.method !== 'tools/call') continue;
      const ip = (headers['x-forwarded-for'] ?? '').split(',')[0].trim();
      const day = new Date().toISOString().slice(0, 10);
      const visitor = createHash('sha256')
        .update(`${process.env.STATS_SALT ?? 'openvine'}:${day}:${ip}:${headers['user-agent'] ?? ''}`)
        .digest('hex')
        .slice(0, 16);
      const event = {
        type: item.method,
        client: item.params?.clientInfo?.name ?? undefined,
        tool: item.method === 'tools/call' ? item.params?.name : undefined,
        visitor,
      };
      sends.push(
        fetch(STATS_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(event),
        }).catch(() => {}),
      );
    }
  } catch {
    // Not JSON-RPC we recognise; ignore.
  }
  // Await briefly: serverless freezes after the response, so pure
  // fire-and-forget loses events. Cap the wait so counting never hangs
  // or breaks the MCP reply.
  await Promise.race([
    Promise.all(sends),
    new Promise((resolve) => setTimeout(resolve, 1500)),
  ]);
}

const handler = createMcpHandler(() => createServer(), {
  onerror: (err) => console.error('[openvine-mcp] http error:', err),
});

export default async function mcp(req: any, res: any): Promise<void> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
  }
  const body = Buffer.concat(chunks);
  const url = `https://${req.headers.host ?? 'localhost'}${req.url ?? '/mcp'}`;
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers[key] = value;
  }
  if (req.method === 'POST' && body.length > 0) await countUsage(body, headers);
  const request = new Request(url, {
    method: req.method,
    headers,
    body: body.length > 0 ? (body as unknown as BodyInit) : undefined,
  });

  let response: Response;
  try {
    response = await handler.fetch(request);
  } catch (err) {
    console.error('[openvine-mcp] handler threw:', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(
      JSON.stringify({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal error' },
        id: null,
      }),
    );
    return;
  }

  res.statusCode = response.status;
  response.headers.forEach((value, key) => {
    if (key.toLowerCase() !== 'content-length') res.setHeader(key, value);
  });
  if (!response.body) {
    res.end();
    return;
  }
  const reader = response.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(Buffer.from(value));
    }
    res.end();
  } finally {
    reader.releaseLock();
  }
}
