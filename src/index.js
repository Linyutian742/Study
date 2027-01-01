/* =========================================================================
   萤窗 · Cloudflare Worker（标准格式 · 后端逻辑重写版）
   Static Assets + Workers AI 绑定 + Durable Objects(SQLite) 真实持久化。

   前端契约不变：/u（中性账户入口）、/ask、/pay/notify、/api/status、/api/probe。
   凭证由平台 [ai] 绑定注入；密码 PBKDF2 不可逆哈希；会话是 DO 内的随机令牌。
   仓库零密钥文件、零令牌、零 Account ID；前端看不到任何接口信息。

   优化重点（热路径）：每个 /u 动作由「4~6 次串行 DO 往返」压缩为 1 次
   （登录 2 次：密码哈希必须在 Worker 侧校验）；会话校验下沉到 DO 内；
   订单激活、用量计数改为 DO 内单条 UPSERT 原子完成；缓存键不再复制消息数组。

   额度原则不变：静态资源 assets 直出（0 次 Worker）；相同 (model+system+问题)
   命中 Cache API 即 0 次推理；并发合并；体检 24h 缓存；容量最多换 1 个备用
   模型并 60s 跨 isolate 熔断。唯一消耗推理的路径仍是 /ask 的真实问答。
   ========================================================================= */

/* CF 新版 runtime（compatibility_date 2025+）的 DurableObject 基类必须显式导入；
   它不是全局对象，旧教程里裸写 `extends DurableObject` 会导致部署校验 10021 失败。 */
import { DurableObject } from "cloudflare:workers";

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};
const MODELS = [
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/qwen/qwen3-30b-a3b-fp8',
];
const DEFAULT_MODEL = MODELS[0];
const CACHE_HOST = 'https://yingchuang-cache.invalid/';
const SESSION_MS = 2592000 * 1000;
const PAY_SUBJECT = plan => '萤窗 · ' + (PLANS[plan]?.name || '会员');
const PLANS = {
  semester: { name: '学期会员', amount: 6800, days: 180 },
  family: { name: '家庭年卡', amount: 19800, days: 365 },
};
const inflight = new Map();          // isolate 内并发去重

/* ---------- 通用工具 ---------- */
const J = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...extra },
});
const now = () => Date.now();
const str = (v, n = 1e9) => String(v ?? '').slice(0, n);
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2, '0')).join('');
const bytes = h => Uint8Array.from(String(h).match(/../g) || [], x => parseInt(x, 16));
const rnd = n => hex(crypto.getRandomValues(new Uint8Array(n)));
const eq = (a, b) => String(a).length === String(b).length &&
  String(a).split('').reduce((r, c, i) => r | (c.charCodeAt(0) ^ String(b).charCodeAt(i)), 0) === 0;
const sha = async t => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
const ttl = e => Number(e.CACHE_TTL || 86400);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const creq = k => new Request(CACHE_HOST + k);
const cached = async k => {
  try { const r = await caches.default.match(creq(k)); return r ? r.json() : null; } catch { return null; }
};
const cache = (k, v, t) => {
  try {
    return caches.default.put(creq(k), new Response(JSON.stringify(v),
      { headers: { 'Cache-Control': 'public, max-age=' + t } }));
  } catch { return Promise.resolve(); }
};

/* ---------- 纯函数：会员视图与权益 ---------- */
const memberView = row => {
  const active = !!(row && row.until > now());
  return { plan: active ? row.plan : 'free', name: active ? (PLANS[row.plan]?.name || '会员') : '免费体验',
    until: active ? row.until : 0, active };
};
const entitlements = m => ({ report: m.active, print: m.active,
  multi: m.active && m.plan === 'family', export: m.active, freeExports: m.active ? 9999 : 3 });

/* ===================== Durable Objects：声明式动作表 ===================== */
const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS users (name TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL, created INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, name TEXT NOT NULL, exp INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS textbooks (name TEXT PRIMARY KEY, zone TEXT, grade INTEGER, vol TEXT, subject TEXT)',
  'CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, name TEXT, plan TEXT, amount INTEGER, status TEXT, created INTEGER)',
  'CREATE TABLE IF NOT EXISTS memberships (name TEXT PRIMARY KEY, plan TEXT, until INTEGER, updated INTEGER)',
  'CREATE TABLE IF NOT EXISTS usage (name TEXT PRIMARY KEY, month TEXT, exports INTEGER)',
];
const GUARD = new Set(['me', 'textbook', 'order', 'pay', 'orders', 'use']);
const Q = {
  session: 'SELECT name,exp FROM sessions WHERE token=?',
  user: 'SELECT * FROM users WHERE name=?',
  textbook: 'SELECT * FROM textbooks WHERE name=?',
  member: 'SELECT * FROM memberships WHERE name=?',
  orders: 'SELECT * FROM orders WHERE name=? ORDER BY created DESC',
  usage: 'SELECT * FROM usage WHERE name=?',
  order: 'SELECT * FROM orders WHERE id=?',
};

/* 每个动作 = 一次 DO 往返内完成全部读写；this 绑定到 YingchuangDB 实例 */
const ACTIONS = {
  /* 注册：判重 + 建用户 + 建会话 + 快照，一次往返 */
  register(b) {
    if (this.one(Q.user, b.name)) return { ok: false, why: 'exists' };
    this.run('INSERT INTO users(name,salt,hash,created) VALUES(?,?,?,?)', b.name, b.salt, b.hash, now());
    this.run('INSERT INTO sessions(token,name,exp) VALUES(?,?,?)', b.token, b.name, b.exp);
    return { ok: true, ...this.snap(b.name) };
  },
  /* 登录第一步：取盐与哈希（密码校验在 Worker 侧） */
  user(b) { return { row: this.one(Q.user, b.name) }; },
  /* 登录第二步：建会话 + 快照 */
  session(b) {
    this.run('INSERT INTO sessions(token,name,exp) VALUES(?,?,?)', b.token, b.name, b.exp);
    return { ok: true, ...this.snap(b.name) };
  },
  logout(b) { this.run('DELETE FROM sessions WHERE token=?', b.token); return { ok: true }; },
  /* 登录态总览：旧版 5 次往返 → 1 次 */
  me(b) { return { ok: true, loggedIn: true, ...this.snap(b.who) }; },
  textbook(b) {
    this.run('INSERT INTO textbooks(name,zone,grade,vol,subject) VALUES(?,?,?,?,?) ' +
      'ON CONFLICT(name) DO UPDATE SET zone=excluded.zone,grade=excluded.grade,vol=excluded.vol,subject=excluded.subject',
      b.who, b.zone, b.grade, b.vol, b.subject);
    return { ok: true };
  },
  order(b) {
    const o = { id: b.id, name: b.who, plan: b.plan, amount: b.amount, status: 'pending', created: now() };
    this.run('INSERT INTO orders(id,name,plan,amount,status,created) VALUES(?,?,?,?,?,?)',
      o.id, o.name, o.plan, o.amount, o.status, o.created);
    return { ok: true, order: o };
  },
  /* 账号内确认 / 支付回调后的激活：原子完成，旧版 6 次往返 → 1 次 */
  pay(b) {
    const o = this.one('SELECT * FROM orders WHERE id=? AND name=?', b.order, b.who);
    if (!o) return { ok: false, why: 'order' };
    this.activate(o);
    const mv = memberView(this.one(Q.member, b.who));
    return { ok: true, member: mv, entitlements: entitlements(mv) };
  },
  settle(b) {
    const o = this.one(Q.order, b.order);
    if (!o) return { ok: false };
    this.activate(o);
    return { ok: true };
  },
  peek(b) { return { row: this.one(Q.order, b.order) }; },
  orders(b) { return { ok: true, rows: this.all(Q.orders, b.who) }; },
  /* 免费导出额度：会员直放；否则单条 UPSERT 原子计数（旧版 4 次往返 → 1 次） */
  use(b) {
    const mv = memberView(this.one(Q.member, b.who));
    if (entitlements(mv).export) return { ok: true, allowed: true };
    const month = new Date().toISOString().slice(0, 7);
    const g = this.one(Q.usage, b.who);
    const used = g && g.month === month ? g.exports : 0;
    if (used >= 3) return { ok: true, allowed: false };
    this.run('INSERT INTO usage(name,month,exports) VALUES(?,?,1) ON CONFLICT(name) DO UPDATE SET ' +
      'month=excluded.month, exports=CASE WHEN month=excluded.month THEN exports+1 ELSE 1 END', b.who, month);
    return { ok: true, allowed: true, left: 2 - used };
  },
};

export class YingchuangDB extends DurableObject {
  constructor(state, env) {
    super(state, env);
    this.sql = state.storage.sql;
    SCHEMA.forEach(q => this.sql.exec(q));
  }
  one(q, ...a) { try { return this.sql.exec(q, ...a).one(); } catch { return null; } }
  all(q, ...a) { return this.sql.exec(q, ...a).toArray(); }
  run(q, ...a) { this.sql.exec(q, ...a); }
  /* 账户快照：4 条本地 SQL，无网络往返 */
  snap(name) {
    const g = this.one(Q.usage, name), month = new Date().toISOString().slice(0, 7);
    const mv = memberView(this.one(Q.member, name));
    return { name, textbook: this.one(Q.textbook, name) || null, member: mv,
      entitlements: entitlements(mv), orders: this.all(Q.orders, name),
      exports: g && g.month === month ? g.exports : 0 };
  }
  activate(o) {
    if (o.status === 'paid') return;
    this.run('UPDATE orders SET status=? WHERE id=?', 'paid', o.id);
    const cur = this.one(Q.member, o.name);
    const base = Math.max(now(), cur && cur.until > now() ? cur.until : 0);
    this.run('INSERT INTO memberships(name,plan,until,updated) VALUES(?,?,?,?) ' +
      'ON CONFLICT(name) DO UPDATE SET plan=excluded.plan,until=excluded.until,updated=excluded.updated',
      o.name, o.plan, base + (PLANS[o.plan] || PLANS.semester).days * 86400000, now());
  }
  async fetch(request) {
    let b; try { b = await request.json(); } catch { return J({ ok: false }); }
    const s = b.token ? this.one(Q.session, b.token) : null;
    b.who = s && s.exp > now() ? s.name : '';
    if (GUARD.has(b.a) && !b.who) return J({ ok: false, why: 'guest' });
    const fn = ACTIONS[b.a];
    return J(fn ? fn.call(this, b) : { ok: false });
  }
}

/* 单次 DO 往返 */
const db = (env, a, b) => env.DB.get(env.DB.idFromName('yingchuang-main'))
  .fetch(new Request('https://db.internal/', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...b, a }),
  })).then(r => r.json());

/* ---------- 账户：PBKDF2 + 会话 ---------- */
async function pwHash(pw, salt) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: bytes(salt), iterations: 100000, hash: 'SHA-256' }, key, 256));
}
const sid = req => (req.headers.get('Cookie') || '').match(/(?:^|;\s*)yc_sid=([A-Za-z0-9]{32,64})/)?.[1] || '';
const sidCookie = (t, max) => 'yc_sid=' + t + '; HttpOnly; SameSite=Lax; Secure; Path=/; Max-Age=' + (max ?? 2592000);
const orderId = () => 'YC' + now().toString(36).toUpperCase() + rnd(6).toUpperCase();

/* ---------- 支付签名 / 验签 ---------- */
const paySign = async (secret, parts) => {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(parts.join('|'))));
};
async function gateway(env, o) {
  if (!env.PAY_MERCHANT_ID || !env.PAY_SIGN_SECRET) return null;
  const subject = PAY_SUBJECT(o.plan);
  return { merchant: env.PAY_MERCHANT_ID, out_trade_no: o.id, amount: o.amount, subject,
    sign: await paySign(env.PAY_SIGN_SECRET, [env.PAY_MERCHANT_ID, o.id, o.amount, subject]),
    notify: '/pay/notify' };
}
async function payNotify(request, env) {
  if (!env.PAY_MERCHANT_ID || !env.PAY_SIGN_SECRET) return J({ ok: false }, 404);
  let b; try { b = await request.json(); } catch { return J({ ok: false }, 400); }
  if (b.status !== 'paid') return J({ ok: true });
  const id = String(b.out_trade_no || '');
  const o = (await db(env, 'peek', { order: id })).row;
  if (!o) return J({ ok: false }, 404);
  const subject = PAY_SUBJECT(o.plan);
  const want = await paySign(env.PAY_SIGN_SECRET, [env.PAY_MERCHANT_ID, id, b.amount, subject]);
  if (!eq(String(b.sign || ''), want)) return J({ ok: false }, 403);
  return J(await db(env, 'settle', { order: id }));
}

/* ---------- /u：前端唯一账户通信路径 ---------- */
async function uRoute(request, env) {
  let b; try { b = await request.json(); } catch { return J({ ok: false }); }
  const a = String(b.a || ''), token = sid(request), exp = now() + SESSION_MS;
  const name = str(b.name, 40).trim(), pw = str(b.pw, 128);

  if (a === 'register') {
    if (name.length < 2 || pw.length < 6) return J({ ok: false, why: 'format' });
    const salt = rnd(16), hash = await pwHash(pw, salt), tk = rnd(32);
    const r = await db(env, 'register', { name, salt, hash, token: tk, exp });
    if (!r.ok) return J({ ok: false, why: 'exists' });
    return J(r, 200, { 'Set-Cookie': sidCookie(tk) });
  }
  if (a === 'login') {
    const u = (await db(env, 'user', { name })).row;
    if (!u || !eq(await pwHash(pw, u.salt), u.hash)) return J({ ok: false, why: 'credential' });
    const tk = rnd(32);
    const r = await db(env, 'session', { name, token: tk, exp });
    return J(r, 200, { 'Set-Cookie': sidCookie(tk) });
  }

  const p = { ...b, token };
  if (a === 'order') { p.id = orderId(); p.plan = PLANS[b.plan] ? b.plan : 'semester'; p.amount = PLANS[p.plan].amount; }
  if (a === 'textbook') {
    p.zone = str(b.zone); p.grade = Number(b.grade) || 7; p.vol = str(b.vol); p.subject = str(b.subject);
  }
  const r = await db(env, a, p);
  if (a === 'logout') return J(r, 200, { 'Set-Cookie': sidCookie('', 0) });
  if (a === 'order' && r.ok) {
    const gw = await gateway(env, r.order);
    return J({ ok: true, order: r.order, mode: gw ? 'gateway' : 'account', gateway: gw });
  }
  return J(r);
}

/* ---------- /ask：唯一推理路径 ---------- */
const SYS = c => [
  '你是「萤窗」的 AI 学习伙伴，1–9 年级。严格按最新版人教版 / 统编（人教社）教材单元讲解内容作答。',
  '科目限：语文、数学、英语、道德与法治、历史、地理、生物学、物理、化学；本年级开设：' +
    (Array.isArray(c?.subs) ? c.subs.join('、') : '') + '，未开设的不讲。',
  '学段：' + (c?.stage || '') + '。用语、例子与深度匹配该年级，不超纲；确需提后续内容须标「拓展（超纲）」。',
  '教材版本：' + (c?.book || '人教版') + '；册别：' + (c?.vol || '') + '；当前单元「' + (c?.unit || '') +
    '」，内容为：' + (c?.text || '') + '。讲解贴合该单元与该版本编排，不虚构册别与单元名。',
  (c?.vol === '结业回顾' ? '本单元为「结业回顾」：九年级不再新授地理 / 生物学，只做八年级结业考回看梳理。' : ''),
  (c?.guide !== 'off') ? '引导模式：先给一条提示或反问，再分步推导，最后给结论；不直接给答案。' : '详解模式：直接给清晰完整的分步讲解。',
  '网页只含教材内容，无学习行为数据；不要虚构掌握度、错题数、学习画像或练习记录。',
  '输出纯文本，可用 ①②③ 与单条换行；不要 Markdown 代码块、# 标题或 HTML 标签；300 字内，结尾可留一个引导性问题。',
].join('\n');

/* 缓存命中 / 熔断 / 最多 2 次推理 / 写缓存，返回文本或 null */
async function infer(env, ctx, key, model, messages) {
  if (await cached('breaker:v1')) return null;
  const alt = MODELS.find(m => m !== model) || DEFAULT_MODEL;
  for (const m of [model, alt]) {
    try {
      const r = await env.AI.run(m, { messages, max_tokens: 420, temperature: 0.6 });
      const t = typeof r === 'string' ? r : r?.response ?? r?.result?.response ??
        r?.choices?.[0]?.message?.content ?? r?.output_text ?? '';
      if (!t) throw new Error('模型返回为空');
      ctx.waitUntil(cache(key, { choices: [{ message: { role: 'assistant', content: String(t) } }] }, ttl(env)));
      return String(t);
    } catch (e) {
      const busy = e?.status === 503 || e?.status === 429 || /capacity|overloaded|rate.?limit/i.test(String(e?.message));
      if (!busy) break;
      if (m === alt) { ctx.waitUntil(cache('breaker:v1', { busy: true }, Number(env.BUSY_COOLDOWN || 60))); break; }
      await sleep(300);
    }
  }
  ctx.waitUntil(cache(key, { error: 'busy' }, 60));   // 失败短缓存，避免重试风暴
  return null;
}

async function askRoute(request, env, ctx) {
  let b; try { b = await request.json(); } catch { return J({ reply: '' }, 400); }
  const q = str(b?.q, 600);
  if (!q) return J({ reply: '' }, 400);
  const sys = SYS(b.ctx);
  const hist = Array.isArray(b.history) ? b.history.slice(-6)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({ role: m.role, content: str(m.content, 800) })) : [];
  const messages = [{ role: 'system', content: sys }].concat(hist, [{ role: 'user', content: q }]);
  const model = env.CF_MODEL || DEFAULT_MODEL;
  /* 归一化键：model + system + 当前问题（最后一条 user 恒为 q，无需复制/倒查数组） */
  const key = await sha(JSON.stringify([model, sys, q]));

  const hit = await cached(key);
  if (hit) {
    const t = hit.error ? '' : str(hit.choices?.[0]?.message?.content);
    return J({ reply: t }, 200, hit.error ? {} : { 'X-Cache': 'HIT' });
  }
  if (!inflight.has(key)) {
    const task = infer(env, ctx, key, model, messages).finally(() => inflight.delete(key));
    inflight.set(key, task);
  }
  const text = await inflight.get(key);
  return J({ reply: text || '' });   // 中性失败信号，不回吐任何上游细节
}

/* ---------- 运维接口：零配置、零推理（体检 24h 缓存） ---------- */
const apiStatus = env => J({ ok: true, name: 'Yingchuang Cloudflare Worker', version: '2.1-core',
  ready: !!env.AI, db: !!env.DB, payment: !!(env.PAY_MERCHANT_ID && env.PAY_SIGN_SECRET) },
200, { 'Cache-Control': 'public, max-age=300' });

async function apiProbe(env, ctx) {
  const key = 'probe:v1', hit = await cached(key);
  if (hit) return J({ ...hit, cached: true });
  let status = 0, detail = 'AI binding 未绑定';
  if (env.AI) {
    try {
      await env.AI.run(env.CF_MODEL || DEFAULT_MODEL, { messages: [{ role: 'user', content: 'hi' }], max_tokens: 8 });
      status = 200; detail = 'AI binding 可用';
    } catch (e) { status = 503; detail = String(e.message || e).slice(0, 180); }
  }
  const out = { ok: true, status, detail };
  ctx.waitUntil(cache(key, out, ttl(env)));
  return J(out);
}

const ROUTES = { '/u': uRoute, '/pay/notify': payNotify, '/ask': askRoute,
  '/api/status': (r, e) => apiStatus(e), '/api/probe': (r, e, c) => apiProbe(e, c) };

export default {
  async fetch(request, env, ctx) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    const fn = ROUTES[new URL(request.url).pathname];
    return fn ? fn(request, env, ctx) : env.ASSETS.fetch(request);
  },
};
