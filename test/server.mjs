/* 本地等价验证：用 Node 模拟 Cloudflare 的 assets 直出 / Workers AI / Cache API /
   Durable Objects(SQLite)。仅用于部署前自测，不参与 wrangler 打包，也不含任何凭证。 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { register } from 'node:module';
import { createHash } from 'node:crypto';
const hashlibLike = buf => createHash('sha256').update(buf).digest('hex').slice(0, 32);

/* 用模块解析钩子把 cloudflare:workers 映射到本地 shim：
   加载的 Worker 源码与线上完全一致；若源码漏了 import，本地会立刻报
   ReferenceError，不会再出现「本地通过、CF 部署 10021 失败」。 */
register('./cf-loader.mjs', import.meta.url);
const { default: worker, YingchuangDB } = await import('../src/index.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const PORT = Number(process.env.PORT || 8899);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const stat = { worker: 0, ai: 0, cacheHit: 0, probe: 0, ask: 0, account: 0, db: 0, doCalls: 0,
  aiArgs: [], askBodies: [], accountBodies: [] };
let busy = false;
const cache = new Map();
globalThis.caches = { default: {
  async match(req) { const e = cache.get(req.url); if (!e || e.exp < Date.now()) return undefined;
    stat.cacheHit++; return new Response(e.body, { status: 200, headers: { 'Content-Type': 'application/json' } }); },
  async put(req, res) { const ttl = Number((res.headers.get('Cache-Control') || '').match(/max-age=(\d+)/)?.[1] || 86400);
    cache.set(req.url, { body: await res.text(), exp: Date.now() + ttl * 1000 }); },
} };

/* 用 node:sqlite 等价 DO 的 state.storage.sql 游标 API */
const native = new DatabaseSync(':memory:');
const sql = {
  exec(q, ...args) {
    stat.db++;
    const rows = native.prepare(q).all(...args);
    return { toArray: () => rows, one: () => rows[0] || null };
  },
};
const doInstance = new YingchuangDB({ storage: { sql } }, {});
const DB = {
  idFromName: () => 'main',
  get: () => ({ async fetch(req) { stat.doCalls++; return doInstance.fetch(req); } }),
};

const env = {
  ASSETS: { async fetch(req) {
    const u = new URL(req.url); let p = u.pathname;
    if (p === '/' || p === '/index.html') p = '/index.html';
    const f = path.join(ROOT, p);
    /* 与 CF 一致：_headers 是配置文件，不作为静态资源对外提供 */
    if (p === '/_headers' || !f.startsWith(ROOT) || !fs.existsSync(f) || !fs.statSync(f).isFile())
      return new Response('Not Found', { status: 404 });
    const buf = fs.readFileSync(f);
    return new Response(buf, { status: 200,
      headers: { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream',
        /* CF Static Assets 默认头：允许缓存但每次必须重新校验 */
        'Cache-Control': 'public, max-age=0, must-revalidate',
        'ETag': '"' + hashlibLike(buf) + '"' } });
  } },
  AI: { async run(model, args) { stat.ai++; stat.aiArgs.push({ model, args });
    if (busy) { const e = new Error('at capacity'); e.status = 503; throw e; }
    return { response: '萤窗：' + (args.messages.at(-1)?.content || '') + ' —— 依据当前人教版单元讲解内容作答。' }; } },
  DB,
  CF_MODEL: '@cf/meta/llama-3.1-8b-instruct-fast',
  CACHE_TTL: '86400',
};
const ctx = { waitUntil: p => Promise.resolve(p).catch(() => {}) };
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type' };

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1:' + PORT);
  if (u.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
  if (u.pathname === '/__stats') return res.writeHead(200, { 'Content-Type': 'application/json', ...CORS })
    .end(JSON.stringify({ ...stat, busy, cacheSize: cache.size,
      users: native.prepare('SELECT COUNT(*) n FROM users').get().n,
      orders: native.prepare('SELECT COUNT(*) n FROM orders').get().n,
      sessions: native.prepare('SELECT COUNT(*) n FROM sessions').get().n,
      members: native.prepare('SELECT COUNT(*) n FROM memberships').get().n }));
  if (u.pathname === '/__busy') { busy = u.searchParams.get('v') === '1';
    return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ busy })); }
  if (u.pathname === '/__reset') { for (const k in stat) if (Array.isArray(stat[k])) stat[k] = []; else if (typeof stat[k] === 'number') stat[k] = 0;
    cache.clear(); busy = false; return res.writeHead(200).end('ok'); }

  // 模拟 CF Static Assets：命中静态文件直接返回，不执行 Worker
  let p = u.pathname === '/' ? '/index.html' : u.pathname;
  const f = path.join(ROOT, p);
  /* 与 CF 一致：_headers 是配置文件不对外提供；默认 max-age=0 + ETag 每次校验 */
  if (p !== '/_headers' && fs.existsSync(f) && fs.statSync(f).isFile() && f.startsWith(ROOT)) {
    const buf = fs.readFileSync(f);
    return res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=0, must-revalidate',
      'ETag': '"' + hashlibLike(buf) + '"', ...CORS })
      .end(buf);
  }
  // 未命中 → 执行 Worker（唯一消耗调用额度的路径）
  stat.worker++;
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = Buffer.concat(chunks).toString();
  const request = new Request('http://127.0.0.1:' + PORT + u.pathname + u.search, {
    method: req.method, headers: req.headers,
    body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
  });
  if (u.pathname === '/api/probe') stat.probe++;
  if (u.pathname === '/ask') { stat.ask++; try { stat.askBodies.push(JSON.parse(body)); } catch {} }
  if (u.pathname === '/u') { stat.account++; try { stat.accountBodies.push(JSON.parse(body)); } catch {} }
  try {
    const r = await worker.fetch(request, env, ctx);
    res.writeHead(r.status, Object.fromEntries(r.headers)).end(Buffer.from(await r.arrayBuffer()));
  } catch (e) {
    res.writeHead(500, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: String(e) }));
  }
});
server.listen(PORT, '127.0.0.1', () => console.log('CF-emulator on http://127.0.0.1:' + PORT));
