/* 本地等价验证：用 Node 模拟 Cloudflare 的 assets 直出 / Workers AI / Cache API。
   仅用于部署前自测，不参与 wrangler 打包，也不含任何凭证。 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../src/index.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const PORT = Number(process.env.PORT || 8899);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const stat = { worker: 0, ai: 0, cacheHit: 0, probe: 0, ask: 0, aiArgs: [], askBodies: [] };
let busy = false;
const cache = new Map();
globalThis.caches = { default: {
  async match(req) { const e = cache.get(req.url); if (!e || e.exp < Date.now()) return undefined;
    stat.cacheHit++; return new Response(e.body, { status: 200, headers: { 'Content-Type': 'application/json' } }); },
  async put(req, res) { const ttl = Number((res.headers.get('Cache-Control') || '').match(/max-age=(\d+)/)?.[1] || 86400);
    cache.set(req.url, { body: await res.text(), exp: Date.now() + ttl * 1000 }); },
} };

const env = {
  ASSETS: { async fetch(req) {
    const u = new URL(req.url); let p = u.pathname;
    if (p === '/' || p === '/index.html') p = '/index.html';
    const f = path.join(ROOT, p);
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || !fs.statSync(f).isFile())
      return new Response('Not Found', { status: 404 });
    return new Response(fs.readFileSync(f), { status: 200,
      headers: { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=3600' } });
  } },
  AI: { async run(model, args) { stat.ai++; stat.aiArgs.push({ model, args });
    if (busy) { const e = new Error('at capacity'); e.status = 503; throw e; }
    return { response: '小芽：' + (args.messages.at(-1)?.content || '') + ' —— 依据当前人教版单元讲解内容作答。' }; } },
  CF_MODEL: '@cf/meta/llama-3.1-8b-instruct-fast',
  CACHE_TTL: '86400',
};
const ctx = { waitUntil: p => Promise.resolve(p).catch(() => {}) };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type' };

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1:' + PORT);
  if (u.pathname === '/__stats') return res.writeHead(200, { 'Content-Type': 'application/json', ...CORS })
    .end(JSON.stringify({ ...stat, busy, cacheSize: cache.size }));
  if (u.pathname === '/__busy') { busy = u.searchParams.get('v') === '1';
    return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ busy })); }
  if (u.pathname === '/__reset') { for (const k in stat) if (Array.isArray(stat[k])) stat[k] = []; else if (typeof stat[k] === 'number') stat[k] = 0;
    cache.clear(); busy = false; return res.writeHead(200).end('ok'); }

  // 模拟 CF Static Assets：命中静态文件直接返回，不执行 Worker
  let p = u.pathname === '/' ? '/index.html' : u.pathname;
  const f = path.join(ROOT, p);
  if (fs.existsSync(f) && fs.statSync(f).isFile() && f.startsWith(ROOT)) {
    return res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=3600', ...CORS })
      .end(fs.readFileSync(f));
  }
  // 未命中 → 执行 Worker（唯一消耗调用额度的路径）
  stat.worker++;
  const chunks = []; for await (const c of req) chunks.push(c);
  const request = new Request('http://127.0.0.1:' + PORT + u.pathname + u.search, {
    method: req.method, headers: req.headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks),
  });
  if (u.pathname === '/api/probe') stat.probe++;
  if (u.pathname === '/ask') { stat.ask++; try { stat.askBodies.push(JSON.parse(Buffer.concat(chunks).toString())); } catch {} }
  try {
    const r = await worker.fetch(request, env, ctx);
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: String(e) }));
  }
});
server.listen(PORT, '127.0.0.1', () => console.log('CF-emulator on http://127.0.0.1:' + PORT));
