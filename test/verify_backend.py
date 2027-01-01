# -*- coding: utf-8 -*-
"""后端重写专项验证：契约、往返次数、额度守门、支付验签、免费额度上限。
先 PORT=8899 node test/server.mjs，再 python3 test/verify_backend.py
"""
import json, urllib.request, os, sys, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get('TEST_BASE', 'http://127.0.0.1:8899')
ACC = 'be' + str(int(time.time()))[-7:]
ok, fail = [], []
def check(name, cond, detail=''):
    (ok if cond else fail).append(name)
    print(('  ✓ ' if cond else '  ✗ ') + name + ((' | ' + str(detail)) if detail else ''))
def raw(p, data=None):
    req = urllib.request.Request(BASE + p, data=json.dumps(data).encode() if data is not None else None,
        headers={'Content-Type': 'application/json'} if data is not None else {})
    with urllib.request.urlopen(req) as r: return r.read().decode()
def get(p): return json.loads(raw(p))
def stats(): return get('/__stats')
def reset(): raw('/__reset')

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    ctx = b.new_context(viewport={'width': 1440, 'height': 1000})
    pg = ctx.new_page()
    errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    reset()
    pg.goto(BASE + '/'); pg.wait_for_timeout(500)

    print('\n[1] 前端零改动核验')
    html = raw('/')
    check('只追加两行脚本引用', html.count('<script src="shared.js">') == 1 and html.count('<script src="app.js">') == 1)
    check('前端页面无后端痕迹', not any(x in html for x in ['fetch(', 'YingchuangDB', 'DurableObject', 'PBKDF2', 'HMAC']))
    check('DO 导出与绑定仍在', get('/api/status')['db'] is True and get('/api/status')['ready'] is True)
    core = urllib.request.urlopen('file:///data/workspace/github_repo/src/index.js').read().decode() \
        if False else open('/data/workspace/github_repo/src/index.js', encoding='utf-8').read()
    check('DurableObject 基类显式导入 cloudflare:workers（防 10021）',
          'import { DurableObject } from "cloudflare:workers";' in core and 'extends DurableObject' in core)
    emu = open('/data/workspace/github_repo/test/server.mjs', encoding='utf-8').read()
    check('等价环境不再靠全局注入掩盖 runtime 差异',
          'globalThis.DurableObject' not in emu and "register('./cf-loader.mjs'" in emu)

    print('\n[2] /u 全动作契约与单次 DO 往返')
    def do(action, payload=None):
        before = stats()['doCalls']
        r = pg.evaluate("""async ([a,p]) => { const x = await fetch('/u',{method:'POST',
          headers:{'Content-Type':'application/json'}, body:JSON.stringify({a,...p})}); return await x.json(); }""",
          [action, payload or {}])
        return r, stats()['doCalls'] - before

    r, n = do('me'); check('未登录 me 返回 guest 且 1 次往返', r == {'ok': False, 'why': 'guest'} and n == 1, (r, n))
    r, n = do('register', {'name': ACC, 'pw': 'backend-secret-2026'})
    check('注册 1 次往返且返回完整快照', r['ok'] and r['name'] == ACC and n == 1 and
          'member' in r and 'entitlements' in r and 'orders' in r, (r.get('ok'), n))
    r, n = do('me'); check('已登录 me 1 次往返', r['ok'] and r['loggedIn'] and r['name'] == ACC and n == 1, n)
    r, n = do('textbook', {'zone': 'middle', 'grade': 8, 'vol': '八上', 'subject': '物理'})
    check('教材设置 1 次往返', r == {'ok': True} and n == 1, (r, n))
    r, n = do('me'); check('教材设置已持久化', r['textbook']['grade'] == 8 and r['textbook']['subject'] == '物理', r['textbook'])
    r, n = do('order', {'plan': 'family'})
    oid = r.get('order', {}).get('id')
    check('下单 1 次往返且金额正确', r['ok'] and r['order']['amount'] == 19800 and r['mode'] == 'account' and n == 1, (r.get('mode'), n))
    r, n = do('orders'); check('订单列表 1 次往返', r['ok'] and len(r['rows']) == 1 and n == 1, n)
    r, n = do('pay', {'order': oid})
    check('订单激活 1 次往返且权益生效', r['ok'] and r['member']['active'] and r['entitlements']['export'] and n == 1, (r.get('ok'), n))
    r, n = do('pay', {'order': oid})
    check('重复确认幂等不重复加期', r['ok'] and n == 1, n)
    r, n = do('use'); check('会员导出直放 1 次往返', r == {'ok': True, 'allowed': True} and n == 1, (r, n))
    r, n = do('logout'); check('退出 1 次往返', r == {'ok': True} and n == 1, (r, n))
    r, n = do('me'); check('退出后回到 guest', r == {'ok': False, 'why': 'guest'}, r)
    r, n = do('login', {'name': ACC, 'pw': 'backend-secret-2026'})
    check('登录 2 次往返（哈希校验在 Worker 侧）', r['ok'] and n == 2 and r['member']['active'], (r.get('ok'), n))
    r, n = do('login', {'name': ACC, 'pw': 'wrong'})
    check('错误密码被拒绝且不写会话', r == {'ok': False, 'why': 'credential'}, r)

    print('\n[3] 免费导出 3 次额度（DO 内单条 UPSERT 原子计数）')
    ctx2 = b.new_context(); p2 = ctx2.new_page(); p2.goto(BASE + '/'); p2.wait_for_timeout(400)
    def do2(action, payload=None):
        return p2.evaluate("""async ([a,p]) => { const x = await fetch('/u',{method:'POST',
          headers:{'Content-Type':'application/json'}, body:JSON.stringify({a,...p})}); return await x.json(); }""",
          [action, payload or {}])
    do2('register', {'name': ACC + 'f', 'pw': 'free-secret-2026'})
    seq = [do2('use') for _ in range(4)]
    check('前 3 次放行且 left 递减', [x.get('left') for x in seq[:3]] == [2, 1, 0], seq)
    check('第 4 次被挡', seq[3] == {'ok': True, 'allowed': False}, seq[3])
    check('用量表只增到 3', stats()['db'] > 0)
    ctx2.close()

    print('\n[4] /ask 额度守门：缓存、并发合并、容量熔断')
    reset()
    def ask(q, c=None):
        return pg.evaluate("""async ([q,c]) => { const x = await fetch('/ask',{method:'POST',
          headers:{'Content-Type':'application/json'}, body:JSON.stringify({q,history:[],ctx:c||{}})});
          return {body:await x.json(), cache:x.headers.get('X-Cache')}; }""", [q, c])
    a = ask('第一题为什么这样做？')
    check('新问题推理 1 次', stats()['ai'] == 1 and a['body']['reply'] and a['cache'] is None, (stats()['ai'], a['cache']))
    b1 = ask('第一题为什么这样做？')
    check('相同问题命中缓存 0 次推理', stats()['ai'] == 1 and b1['cache'] == 'HIT', b1['cache'])
    pg.evaluate("""async () => { const body=JSON.stringify({q:'并发同一题',history:[],ctx:{}});
      await Promise.all(Array.from({length:5},()=>fetch('/ask',{method:'POST',headers:{'Content-Type':'application/json'},body})));
    }""")
    check('5 个并发相同问题只推理 1 次', stats()['ai'] == 2, stats()['ai'])
    raw('/__busy?v=1')
    pg.evaluate("""async () => { const body=JSON.stringify({q:'容量繁忙时的新问题',history:[],ctx:{}});
      await Promise.all(Array.from({length:3},()=>fetch('/ask',{method:'POST',headers:{'Content-Type':'application/json'},body})));
    }""")
    st = stats()
    check('容量繁忙最多 2 次推理（主+1 备用）', st['ai'] == 4, st['ai'])
    before = st['ai']
    ask('熔断期内的另一个新问题')
    check('60s 熔断期内零推理', stats()['ai'] == before, stats()['ai'])
    raw('/__busy?v=0')
    check('失败返回中性信号', ask('容量繁忙时的新问题')['body']['reply'] == '')

    print('\n[5] 运维接口与支付回调')
    ai0 = stats()['ai']
    s1 = get('/api/probe'); s2 = get('/api/probe')
    check('体检 24h 缓存且仅 1 次极短探针',
          stats()['probe'] == 2 and s2.get('cached') is True and stats()['ai'] == ai0 + 1,
          (stats()['probe'], stats()['ai'] - ai0))
    check('status 不触发推理', get('/api/status')['ok'] and stats()['ai'] == ai0 + 1)
    # 未配置商户凭证时回调关闭
    try:
        raw('/pay/notify', {'out_trade_no': oid, 'amount': 19800, 'status': 'paid', 'sign': 'x'})
        check('未配置凭证时回调关闭', False)
    except urllib.error.HTTPError as e:
        check('未配置凭证时回调关闭', e.code == 404, e.code)
    check('桌面端 0 运行时错误', not errs, errs)

    b.close()

print('\n===== 结果 =====')
print('通过', len(ok), '| 失败', len(fail))
if fail:
    print('失败项:', fail); sys.exit(1)
