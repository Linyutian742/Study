# -*- coding: utf-8 -*-
"""浏览器级验证：额度守门、前端零接口痕迹、密钥密封与两端功能。
先 PORT=8899 node test/server.mjs，再 TEST_BASE=http://127.0.0.1:8899 python3 test/browser-test.py
"""
import json, urllib.request, os, re
from playwright.sync_api import sync_playwright

BASE = os.environ.get('TEST_BASE', 'http://127.0.0.1:8899')
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def raw(path):
    with urllib.request.urlopen(BASE + path) as r:
        return r.read().decode()

def get(path): return json.loads(raw(path))
def stats(): return get('/__stats')
def reset(): raw('/__reset')

BANNED = ['API Key', 'API 令牌', '服务商', '网关地址', '端点状态', '端点检测', '令牌', '保存并连接', 'BAILU', 'Cloudflare', 'chat/completions', '/openapi/v1',
          '/cf/v1', 'Account ID', '检测端点', '服务端体检', '保存并连接', '连接 AI']

print('=== 0. 前端零接口痕迹 ===')
for f in ['public/ai-learning-design.html', 'public/mobile.html', 'public/bridge.js', 'public/shared.js']:
    text = open(os.path.join(ROOT, f), encoding='utf-8').read()
    hits = {w: text.count(w) for w in BANNED if w in text}
    print(f'  {f}:', hits or '干净')
    assert not hits, (f, hits)

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/local/bin/chromium', args=['--no-sandbox'])

    # 1. 静态分发零 Worker
    reset()
    s0 = stats()
    d = raw('/'); js = raw('/shared.js'); br = raw('/bridge.js')
    s1 = stats()
    print('=== 1. 静态分发 ===', len(d), len(js), len(br),
          '| Worker', s1['worker'] - s0['worker'], 'AI', s1['ai'] - s0['ai'])
    assert s1['worker'] == s0['worker'] and s1['ai'] == 0
    assert '/ask' in br and 'localStorage' not in br

    # 2. 运维自检（前端不调用）
    reset()
    st = get('/api/status'); pr = get('/api/probe'); s = stats()
    print('=== 2. 自检 ===', st['ok'], st['ready'], '| 体检状态', pr['status'], '| AI探针', s['ai'])
    pr2 = get('/api/probe'); s2 = stats()
    assert s2['ai'] == s['ai'], '体检结果应命中 24h 缓存'
    print('   二次体检命中缓存, AI 增量', s2['ai'] - s['ai'])

    # 3. 电脑版
    reset(); pg = b.new_page(viewport={'width': 1440, 'height': 900}); errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    responses = []
    pg.on('response', lambda r: responses.append((r.url, r.status)))
    pg.goto(BASE + '/'); pg.wait_for_timeout(1100)
    print('=== 3. 电脑版 ===', pg.url.split('/')[-1], '| 错误', errs)
    print('   单元', pg.evaluate('unitCount()'), '左栏', pg.locator('#unitTree .unit-i').count(),
          '辨析', pg.locator('#steps .step').count(), '标题', pg.locator('#kpTitle').inner_text())
    print('   徽标', pg.locator('#backendBadge').inner_text(), '| 设置面板', pg.locator('#settingsOverlay').count())
    assert pg.evaluate('unitCount()') == 540
    assert pg.locator('#steps .step').count() == 3
    assert pg.locator('#settingsOverlay').count() == 0
    assert not errs
    pg.screenshot(path=os.path.join(ROOT, '..', '_final_pc.png'), full_page=False)

    # 4. 聊天：首次 / 重复缓存 / 并发 / 换单元
    pg.fill('#askInput', '讲讲这个单元'); pg.click('.ask-box button'); pg.wait_for_timeout(900)
    s = stats(); print('=== 4. 首次提问 ===', 'ask', s['ask'], 'AI', s['ai'],
                       '| 回复', pg.locator('#chat .msg').last.inner_text()[:70].replace('\n', ' '))
    assert s['ai'] == 1
    bodies = s['askBodies']
    assert bodies and 'ctx' in bodies[0] and 'q' in bodies[0]
    assert 'sk-' not in json.dumps(bodies, ensure_ascii=False)
    pg.fill('#askInput', '讲讲这个单元'); pg.click('.ask-box button'); pg.wait_for_timeout(800)
    print('   重复提问 AI', stats()['ai'], 'cacheHit', stats()['cacheHit'])
    assert stats()['ai'] == 1
    pg.evaluate("Promise.all([askAI('并发同一个问题'),askAI('并发同一个问题'),askAI('并发同一个问题')])")
    pg.wait_for_timeout(900)
    print('   并发同问 AI', stats()['ai'])
    assert stats()['ai'] == 2
    pg.locator('#unitTree .unit-i').nth(3).click(); pg.wait_for_timeout(250)
    pg.fill('#askInput', '讲讲这个单元'); pg.click('.ask-box button'); pg.wait_for_timeout(800)
    print('   换单元同问 AI', stats()['ai'])
    assert stats()['ai'] == 3

    # 5. 容量熔断 ≤2 次 + 内部切换备用通道（前端无感）
    raw('/__busy?v=1'); before = stats()['ai']
    pg.fill('#askInput', '容量测试新问题'); pg.click('.ask-box button'); pg.wait_for_timeout(1200)
    after = stats()['ai']
    print('=== 5. 容量场景 ===', 'AI增量', after - before,
          '模型序列', [x['model'] for x in stats()['aiArgs'][before:after]])
    assert after - before <= 2
    pg.fill('#askInput', '熔断期间新问题'); pg.click('.ask-box button'); pg.wait_for_timeout(800)
    print('   熔断后再问 AI', stats()['ai'], '| 回复',
          pg.locator('#chat .msg').last.inner_text()[:70].replace('\n', ' '))
    assert stats()['ai'] == after, '熔断期内应零推理'
    assert '暂时没能回答' in pg.locator('#chat .msg').last.inner_text()
    raw('/__busy?v=0')

    # 6. 响应体不泄露密钥与上游细节
    leaked = [(u, st) for u, st in responses if 'api/' in u]
    print('=== 6. 前端请求过的自检路径 ===', leaked, '（应为空）')
    assert not leaked
    print('   浏览器端响应路径', sorted(set(u.replace(BASE, '') for u, _ in responses)))

    # 7. 搜索 / 视图 / 全景
    pg.fill('#globalSearch', '空气和氧气'); pg.press('#globalSearch', 'Enter'); pg.wait_for_timeout(400)
    print('=== 7. 搜索 ===', pg.locator('#kpTitle').inner_text(),
          '| 全景卡', pg.locator('#panoStats .stat-card').count(), '| 错误', errs)

    # 8. 手机版
    reset()
    m = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2,
                   is_mobile=True, has_touch=True,
                   user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Mobile/15E148')
    me = []; m.on('pageerror', lambda e: me.append(str(e)))
    m.goto(BASE + '/'); m.wait_for_timeout(1000)
    print('=== 8. 手机版 ===', m.url.split('/')[-1], '| 单元', m.evaluate('unitCount()'),
          '辨析', m.locator('#steps .step').count(), '目录', m.locator('#unitList .uitem').count(),
          '| 设置面板', m.locator('#sheet').count(), '| 错误', me)
    print('   徽标', m.locator('#mBadge').inner_text())
    assert m.locator('#sheet').count() == 0 and not me
    m.screenshot(path=os.path.join(ROOT, '..', '_final_mobile.png'), full_page=False)
    m.click('#tabbar button[data-t="ai"]'); m.wait_for_timeout(150)
    m.fill('#askInput', '讲讲这个单元'); m.click('.askbox button'); m.wait_for_timeout(900)
    print('   手机提问 ask', stats()['ask'], 'AI', stats()['ai'],
          '| 回复', m.locator('#chat .msg').last.inner_text()[:70].replace('\n', ' '))
    assert stats()['ai'] == 1 and not me
    assert not errs and not me
    print('\n=== 全部通过 ===')
    b.close()
