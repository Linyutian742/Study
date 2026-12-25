/* =========================================================================
   Zhiya AI Learning — Cloudflare Worker (standard format)
   Static Assets + Workers AI binding.

   凭证由 Cloudflare 平台通过 [ai] 绑定注入，项目中不存在任何密钥文件、
   令牌、Account ID 或密钥配置代码，前端也看不到任何接口信息。

   额度原则（每次调用都算数）：
   1. 静态资源由 assets 直出，不进 Worker —— 页面/数据/辨析卡 0 次调用；
   2. 相同 (model + system + 当前问题) 命中 Cache API 即返回 —— 0 次推理；
   3. 同 isolate 并发相同请求合并为一次 —— in-flight 去重；
   4. 运维体检结果缓存 24h —— 每天最多 1 次极短探针；
   5. 容量错误仅换 1 个备用模型 —— 上限 2 次推理，随后 60s 熔断零推理；
   6. 唯一消耗推理的路径：/ask 的真实问答。
   ========================================================================= */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Max-Age': '86400',
};
const CF_MODELS = [
  '@cf/meta/llama-3.1-8b-instruct-fast',
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  '@cf/meta/llama-4-scout-17b-16e-instruct',
  '@cf/qwen/qwen3-30b-a3b-fp8',
];
const FALLBACK_MODEL = CF_MODELS[0];
const CACHE_HOST = 'https://zhiya-cache.invalid/';
const inflight = new Map();          // isolate 内并发去重

const J = (obj, status = 200, extra = {}) =>
  new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...extra },
  });
const TTL = env => Number(env.CACHE_TTL || 86400);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function hash(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
}
const cacheReq = key => new Request(CACHE_HOST + key);
async function cached(key) {
  try { const r = await caches.default.match(cacheReq(key)); return r ? r.json() : null; }
  catch { return null; }
}
function store(key, value, ttl) {
  try {
    return caches.default.put(cacheReq(key), new Response(JSON.stringify(value), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + ttl },
    }));
  } catch { return Promise.resolve(); }
}

/* 统一推理入口：缓存 → 并发去重 → 熔断 → 有限重试 → 写缓存 */
async function runAI(env, ctx, body) {
  const model = body.model || env.CF_MODEL || FALLBACK_MODEL;
  const messages = body.messages || [];
  const maxTokens = Math.min(Number(body.max_tokens || 420), 420);
  /* 归一化缓存键：system（含当前单元上下文）+ 最后一条 user 问题。
     多轮历史仍完整发给模型，但重复问同一问题不再重复消耗推理额度。 */
  const sys = messages.filter(m => m.role === 'system').map(m => m.content).join('\n');
  const lastUser = [...messages].reverse().find(m => m.role === 'user');
  const key = await hash(JSON.stringify([model, sys, lastUser?.content || '']));

  const hit = await cached(key);
  if (hit) return { ...hit, cached: true };
  if (inflight.has(key)) return inflight.get(key);

  const task = (async () => {
    /* 容量熔断存于 Cache API（跨 isolate 生效）：冷却期内零推理 */
    if (await cached('breaker:v1'))
      return { error: 'busy', status: 503 };
    const alt = CF_MODELS.find(m => m !== model) || FALLBACK_MODEL;
    const models = [model, alt];
    let last;
    for (let i = 0; i < models.length; i++) {
      try {
        const r = await env.AI.run(models[i], { messages, max_tokens: maxTokens, temperature: 0.6 });
        const text = typeof r === 'string' ? r : r?.response ?? r?.result?.response ??
          r?.choices?.[0]?.message?.content ?? r?.output_text ?? '';
        if (!text) throw new Error('模型返回为空');
        const out = { choices: [{ message: { role: 'assistant', content: String(text) } }] };
        ctx.waitUntil(store(key, out, TTL(env)));
        return out;
      } catch (e) {
        last = e;
        const busy = e?.status === 503 || e?.status === 429 || /capacity|overloaded|rate.?limit/i.test(String(e?.message));
        if (!busy || i === models.length - 1) {        // 非容量错误立即停；容量最多换 1 个模型
          if (busy) ctx.waitUntil(store('breaker:v1', { busy: true }, Number(env.BUSY_COOLDOWN || 60)));
          break;
        }
        await sleep(300);
      }
    }
    // 失败结果短缓存，避免重试风暴反复消耗额度
    ctx.waitUntil(store(key, { error: 'busy' }, 60));
    return { error: 'busy', status: 503 };
  })().finally(() => inflight.delete(key));

  inflight.set(key, task);
  return task;
}

/* ---------- /ask：前端唯一通信入口，中性路径，不含任何接口信息 ---------- */
function systemFromCtx(c) {
  c = c || {};
  const guide = c.guide !== 'off';
  return [
    '你是「小芽」，1–9 年级 AI 学习伙伴。严格按最新版人教版 / 统编（人教社）教材单元讲解内容作答。',
    '科目限：语文、数学、英语、道德与法治、历史、地理、生物学、物理、化学；本年级开设：' +
      (Array.isArray(c.subs) ? c.subs.join('、') : '') + '，未开设的不讲。',
    '学段：' + (c.stage || '') + '。用语、例子与深度匹配该年级，不超纲；确需提后续内容须标「拓展（超纲）」。',
    '教材版本：' + (c.book || '人教版') + '；册别：' + (c.vol || '') + '；当前单元「' + (c.unit || '') +
      '」，内容为：' + (c.text || '') + '。讲解贴合该单元与该版本编排，不虚构册别与单元名。',
    (c.vol === '结业回顾' ? '本单元为「结业回顾」：九年级不再新授地理 / 生物学，只做八年级结业考回看梳理。' : ''),
    guide ? '引导模式：先给一条提示或反问，再分步推导，最后给结论；不直接给答案。' : '详解模式：直接给清晰完整的分步讲解。',
    '网页只含教材内容，无学习行为数据；不要虚构掌握度、错题数、学习画像或练习记录。',
    '输出纯文本，可用 ①②③ 与单条换行；不要 Markdown 代码块、# 标题或 HTML 标签；300 字内，结尾可留一个引导性问题。',
  ].join('\n');
}

async function askRoute(request, env, ctx) {
  let b;
  try { b = await request.json(); } catch { return J({ reply: '' }, 400); }
  const q = String((b && b.q) || '').slice(0, 600);
  if (!q) return J({ reply: '' }, 400);
  const hist = Array.isArray(b.history) ? b.history.slice(-6)
    .filter(m => m && (m.role === 'user' || m.role === 'assistant'))
    .map(m => ({ role: m.role, content: String(m.content || '').slice(0, 800) })) : [];
  const messages = [{ role: 'system', content: systemFromCtx(b.ctx) }]
    .concat(hist, [{ role: 'user', content: q }]);

  const out = await runAI(env, ctx, { model: env.CF_MODEL || FALLBACK_MODEL, messages, max_tokens: 420 });
  if (out.error) return J({ reply: '' });        // 中性失败信号，不回吐任何上游细节
  return J({ reply: out.choices[0].message.content }, 200,
    out.cached ? { 'X-Cache': 'HIT' } : {});
}

/* ---------- /api/status：运维自检，纯本地，零推理 ---------- */
function apiStatus(env) {
  return J({
    ok: true,
    name: 'Zhiya Cloudflare Worker',
    version: '1.0-cf',
    ready: !!env.AI,
  }, 200, { 'Cache-Control': 'public, max-age=300' });
}

/* ---------- /api/probe：运维体检，24h 缓存，每天最多 1 次极短探针 ---------- */
async function apiProbe(env, ctx) {
  const key = 'probe:v1';
  const hit = await cached(key);
  if (hit) return J({ ...hit, cached: true });
  let status = 0, detail = 'AI binding 未绑定';
  if (env.AI) {
    try {
      await env.AI.run(env.CF_MODEL || FALLBACK_MODEL,
        { messages: [{ role: 'user', content: 'hi' }], max_tokens: 8 });
      status = 200; detail = 'AI binding 可用';
    } catch (e) { status = 503; detail = String(e.message || e).slice(0, 180); }
  }
  const out = { ok: true, status, detail };
  ctx.waitUntil(store(key, out, TTL(env)));
  return J(out);
}

export default {
  async fetch(request, env, ctx) {
    const p = new URL(request.url).pathname;
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (p === '/ask') return askRoute(request, env, ctx);
    if (p === '/api/status') return apiStatus(env);
    if (p === '/api/probe') return apiProbe(env, ctx);
    return env.ASSETS.fetch(request);
  },
};
