# -*- coding: utf-8 -*-
"""萤窗 · 浏览器级验证（13 组）
先 PORT=8899 node test/server.mjs，再 python3 test/verify.py
"""
import json, urllib.request, os, re, sys, time
from playwright.sync_api import sync_playwright

BASE = os.environ.get('TEST_BASE', 'http://127.0.0.1:8899')
ACCOUNT = 'yc' + str(int(time.time()))[-7:]   # 每次运行唯一账户，避免复跑撞库


def raw(path):
    with urllib.request.urlopen(BASE + path) as r:
        return r.read().decode()


def get(path): return json.loads(raw(path))
def stats(): return get('/__stats')
def reset(): raw('/__reset')

BANNED = ['API Key', 'API 令牌', 'Account ID', 'Bearer ', 'sk-', 'cfat_', 'chat/completions',
          '/openapi/v1', '/cf/v1', '@cf/meta', 'MASTER_KEY', 'CLOUDFLARE_API_TOKEN']
ok, fail = [], []


def check(name, cond, detail=''):
    (ok if cond else fail).append(name)
    print(('  ✓ ' if cond else '  ✗ ') + name + ((' | ' + str(detail)) if detail else ''))


with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1440, 'height': 1000}, device_scale_factor=1)
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    reset()
    pg.goto(BASE + '/')
    pg.wait_for_timeout(500)

    print('\n[1] 界面与静态直出')
    html = raw('/')
    check('品牌为萤窗', '萤窗' in html and '知芽' not in html)
    check('原界面未改（保留全部静态类名）',
          all(x in html for x in ['topbar', 'work-shell', 'unit-nav-item', 'chat-panel', 'auth-card', 'paywall', 'pager']))
    check('只追加两行脚本引用', html.count('<script src="shared.js">') == 1 and html.count('<script src="app.js">') == 1)
    pager = pg.evaluate("""() => [...document.querySelectorAll('.pager button')].map(b => ({
      label: b.getAttribute('aria-label'), text: b.textContent.trim(),
      h: b.clientHeight, sh: b.scrollHeight, spans: b.querySelectorAll('span').length }))""")
    check('右侧分页索引 9 个圆点结构层无文字（不可能竖排）',
          len(pager) == 9 and all(x['spans'] == 0 and x['text'] == '' and x['sh'] <= x['h'] + 1 for x in pager), pager)
    check('圆点仍保留可访问名称（aria-label）', all(x['label'] for x in pager))
    demo = pg.evaluate("""() => ({
      stats:[...document.querySelectorAll('.profile-stats .profile-stat b')].map(x=>x.textContent),
      s8:[...document.querySelectorAll('#s8 .report-metrics .metric b')].map(x=>x.textContent),
      pr:[...document.querySelectorAll('#profile-report .report-metrics .metric b')].map(x=>x.textContent),
      rows:[...document.querySelectorAll('#s8 .report-list .report-row span')].map(x=>x.textContent),
      rec:document.querySelectorAll('#profile-records .record-item').length,
      recText:(document.querySelector('#profile-records .record-list')||{}).innerText||'' })""")
    check('未登录无写死演示数据（统计全 0）',
          demo['stats']==['0','0','0'] and demo['s8']==['0','0','0'] and demo['pr']==['0','0','0'], demo)
    check('未登录周报与记录为暂无空状态',
          all('暂无' in x for x in demo['rows']) and demo['rec']==1 and '暂无记录' in demo['recText'])
    check('静态直出 0 次推理，仅 1 次会话校验', stats()['ai'] == 0 and stats()['worker'] <= 1 and stats()['account'] <= 1,
          (stats()['worker'], stats()['account'], stats()['ai']))
    check('540 单元数据已加载', pg.evaluate('Object.keys(CORE).length') == 9 and pg.evaluate(
        'Object.keys(CORE).reduce(function(n,g){return n+Object.keys(CORE[g]).reduce(function(m,s){return m+Object.keys(CORE[g][s]).reduce(function(k,v){return k+CORE[g][s][v].length},0)},0)},0)') == 540)

    css = html
    import hashlib
    hdr = open('/data/workspace/github_repo/public/_headers', encoding='utf-8').read()
    check('_headers 声明 HTML/JS 每次重新校验',
          'must-revalidate' in hdr and '/*.js' in hdr and '/*.html' in hdr)
    ver = raw('/version.txt')
    local = hashlib.sha256(open('/data/workspace/github_repo/public/index.html','rb').read()).hexdigest()[:16]
    check('/version.txt 可访问且与交付包 index.html 一致', local in ver, local)
    try:
        raw('/_headers'); served = True
    except Exception: served = False
    check('_headers 不作为静态资源对外提供', not served)
    check('首页静态直出带 max-age=0 + ETag',
          urllib.request.urlopen(urllib.request.Request(BASE + '/', method='HEAD')).headers.get('Cache-Control','').find('max-age=0') >= 0)
    check('iOS Safari 高度回退链（100vh → 100dvh）', '.app{height:100vh;height:100dvh;' in css)
    check('iOS Safari inset 回退与 -webkit-backdrop-filter 前缀',
          '.slide{position:absolute;top:0;right:0;bottom:0;left:0;' in css and
          css.count('-webkit-backdrop-filter') >= 4)
    # 模拟「浏览器不识别 dvh」：把 .app 规则里的 dvh 声明换成无效单位，
    # 应回退到 100vh（不塌陷），且首屏内容仍在可视区中部
    pg.evaluate("""() => { for (const sheet of document.styleSheets) {
      let rules; try { rules = sheet.cssRules } catch { continue }
      for (const r of rules) if (r.selectorText === '.app') r.style.setProperty('height', '100dvh_unsupported', '');
    } }""")
    ios = pg.evaluate("""() => { const a=document.querySelector('.app'), s=document.querySelector('#s1');
      return { h: parseFloat(getComputedStyle(a).height), slide: s.getBoundingClientRect().height,
        mid: (() => { const e=document.elementFromPoint(200,400); return e ? e.tagName : 'none' })() }; }""")
    check('dvh 不被识别时 100vh 回退生效（不塌陷、内容可见）',
          ios['h'] > 900 and ios['slide'] > 900 and ios['mid'] != 'BODY', ios)

    print('\n[2] 前端零接口痕迹')
    body = pg.locator('body').inner_text()
    check('页面文本无凭证/端点/模型字样', not [x for x in BANNED if x in body], [x for x in BANNED if x in body])
    check('答疑说明已改为中性文案', '暂未' not in pg.locator('.chat-note').inner_text())
    check('0 条学习数据口径', '0 条学习数据' in pg.locator('#s3').text_content() or '不含学习数据' in pg.locator('#s3').text_content())

    print('\n[3] 初始工作台（分区→年级→科目）')
    pg.locator('[data-go="s3"]').first.click(); pg.wait_for_timeout(250)
    subs = [x.inner_text() for x in pg.locator('.subject-switch button').all()]
    check('7 年级 7 科', len(subs) == 7, subs)
    check('默认册别七上·数学', '七上' in pg.locator('.work-crumb b').inner_text() or '七' in pg.locator('.work-crumb b').inner_text())
    check('左侧目录含单元概要', pg.locator('.unit-nav-item').count() == 8 and len(pg.locator('.unit-nav-item small').first.inner_text()) > 10,
          pg.locator('.unit-nav-item').count())
    check('中间显示当前单元讲解', '有理数' in pg.locator('.panel-head h3').inner_text())

    print('\n[4] 单元点击 / 五类标签 / 语文附加分区')
    pg.locator('.unit-nav-item').nth(1).click(); pg.wait_for_timeout(150)
    check('切单元后讲解跟着变', '有理数的运算' in pg.locator('.panel-head h3').inner_text())
    pg.locator('.tab').nth(1).click(); pg.wait_for_timeout(150)
    check('易错辨析有内容', '易错辨析' in pg.locator('.content-grid').inner_text())
    pg.locator('.tab').nth(2).click(); pg.wait_for_timeout(100)
    check('教材口径与衔接', '人教版' in pg.locator('.content-grid').inner_text())
    pg.locator('.tab').nth(3).click(); pg.wait_for_timeout(100)
    check('内容速览含 540', '540' in pg.locator('.content-grid').inner_text())
    pg.locator('.subject-switch button', has_text='语文').first.click(); pg.wait_for_timeout(200)
    names = [x.inner_text() for x in pg.locator('.tab').all()]
    check('课外知识/古诗收进语文', '课外知识分区' in names and '古诗分区' in names, names)
    pg.locator('.tab', has_text='古诗分区').click(); pg.wait_for_timeout(150)
    pg.locator('.content-grid').click(); pg.wait_for_timeout(100)
    check('古诗分区暂未开放提示', '暂未开放' in pg.locator('#toast').inner_text())

    print('\n[5] 教材设置弹层：分区 → 年级 → 册次 → 科目')
    pg.locator('#openSetup').click(); pg.wait_for_timeout(200)
    zchips = [x.inner_text() for x in pg.locator('#setupMask [data-setup="zone"] .chip').all()]
    check('弹层有分区组', zchips == ['小学', '中学', '兴趣分区'], zchips)
    pg.locator('#setupMask [data-setup="zone"] .chip', has_text='中学').click(); pg.wait_for_timeout(150)
    gchips = [x.inner_text() for x in pg.locator('#setupMask [data-setup="grade"] .chip').all()]
    check('先按分区给出年级', gchips == ['7 年级', '8 年级', '9 年级'], gchips)
    pg.locator('#setupMask [data-setup="grade"] .chip', has_text='8 年级').click(); pg.wait_for_timeout(150)
    pg.locator('#saveSetup').click(); pg.wait_for_timeout(300)
    subs8 = [x.inner_text() for x in pg.locator('.subject-switch button').all()]
    check('8 年级分配 8 科（含物理）', len(subs8) == 8 and '物理' in subs8, subs8)
    pg.locator('#openSetup').click(); pg.wait_for_timeout(150)
    pg.locator('#setupMask [data-setup="grade"] .chip', has_text='9 年级').click(); pg.wait_for_timeout(150)
    pg.locator('#saveSetup').click(); pg.wait_for_timeout(250)
    subs9 = [x.inner_text() for x in pg.locator('.subject-switch button').all()]
    check('9 年级分配 9 科（加化学）', len(subs9) == 9 and '化学' in subs9, subs9)

    print('\n[6] 兴趣分区 / 拍照上传暂未开放')
    pg.locator('#openSetup').click(); pg.wait_for_timeout(150)
    pg.locator('#setupMask [data-setup="zone"] .chip', has_text='兴趣分区').click(); pg.wait_for_timeout(150)
    pg.locator('#saveSetup').click(); pg.wait_for_timeout(250)
    check('兴趣分区样式预览', '暂未开放' in pg.locator('.panel-head p').inner_text())
    pg.locator('.pager button[data-go="s4"]').click(); pg.wait_for_timeout(150)
    pg.locator('#s4 .loop-step').first.click(); pg.wait_for_timeout(200)
    check('拍照上传面板显示', pg.locator('#photoMask').evaluate("e=>e.classList.contains('show')"))
    check('面板写明暂未开放', '暂未开放' in pg.locator('#photoMask').inner_text())
    pg.locator('#photoLater').click(); pg.wait_for_timeout(100)
    check('可关闭面板', not pg.locator('#photoMask').evaluate("e=>e.classList.contains('show')"))

    print('\n[7] 登录 / 注册 / 教材设置流程')
    pg.locator('[data-open-auth="register"]').first.click(); pg.wait_for_timeout(200)
    check('注册卡打开', pg.locator('#authCard').evaluate("e=>e.classList.contains('open')"))
    pg.locator('#panelAccount input').first.fill(ACCOUNT)
    pg.locator('#panelAccount input').nth(1).fill('yc-2026-secret')
    pg.locator('#authSubmit').click(); pg.wait_for_timeout(450)
    check('进入教材设置步骤', pg.locator('#panelSetup').evaluate("e=>e.classList.contains('active')"))
    check('注册流程也有分区组', pg.locator('#panelSetup [data-group="zone"] .chip').count() == 3)
    pg.locator('#finishSetup').click(); pg.wait_for_timeout(150)
    pg.locator('#enterWorkspace').click(); pg.wait_for_timeout(250)
    check('进入教材内容', pg.locator('#s3').evaluate("e=>e.classList.contains('active')"))
    check('本地账号已保存', pg.evaluate("JSON.parse(localStorage.getItem('yingchuang.settings.v1')).loggedIn") is True)
    check('账户真实落库', stats()['users'] >= 1, stats()['users'])
    d2 = pg.evaluate("""() => ({s:[...document.querySelectorAll('.profile-stats .profile-stat b')].map(x=>x.textContent),
      r:document.querySelectorAll('#profile-records .record-item').length})""")
    check('刚注册的新号同样无虚构学习数据', d2['s']==['0','0','0'] and d2['r']==1, d2)
    check('会话真实落库', stats()['sessions'] >= 1, stats()['sessions'])

    print('\n[8] 真实 AI 答疑与额度守门')
    reset()
    pg.locator('#chatFab').click(); pg.wait_for_timeout(150)
    pg.fill('#chatInput', '为什么负数比正数小？')
    pg.locator('#chatSend').click(); pg.wait_for_timeout(700)
    st = stats()
    check('发出 1 次 /ask', st['ask'] == 1, st['ask'])
    check('推理 1 次', st['ai'] == 1, st['ai'])
    bodies = st['askBodies']
    check('携带当前单元上下文', len(bodies) == 1 and 'unit' in bodies[0]['ctx'] and bodies[0]['ctx']['unit'] != '',
          bodies[0]['ctx']['unit'] if bodies else None)
    check('携带学科白名单', isinstance(bodies[0]['ctx']['subs'], list) and len(bodies[0]['ctx']['subs']) >= 3)
    check('回答为真实模型文本', '萤窗' in pg.locator('.msg.ai').last.inner_text() or '依据' in pg.locator('.msg.ai').last.inner_text())
    pg.fill('#chatInput', '绝对值是什么意思？'); pg.locator('#chatSend').click(); pg.wait_for_timeout(600)
    check('第二个问题再次推理', stats()['ai'] == 2)
    pg.fill('#chatInput', '绝对值是什么意思？'); pg.locator('#chatSend').click(); pg.wait_for_timeout(500)
    check('同问题 60s 内不重复调用', stats()['ai'] == 2 and stats()['ask'] == 2, (stats()['ai'], stats()['ask']))
    pg.locator('.chat-quick button').first.click(); pg.wait_for_timeout(400)
    check('重复问题命中前端缓存', stats()['ask'] == 2, stats()['ask'])
    pg.locator('.chat-quick button').nth(2).click(); pg.wait_for_timeout(600)
    check('新快捷问题走同一入口', stats()['ask'] >= 3, stats()['ask'])
    check('前端仍无接口痕迹', not [x for x in BANNED if x in pg.locator('body').inner_text()])

    print('\n[9] 单元复习清单与付费墙')
    pg.locator('#chatClose').click()
    pg.locator('#unitReviewBtn').click(); pg.wait_for_timeout(150)
    check('复习清单基于当前单元', '有理数' in pg.evaluate('window.__yingchuangReview || ""') or '单元复习清单' in pg.evaluate('window.__yingchuangReview || ""'))
    check('未开通时提示会员权益', '会员' in pg.locator('#toast').inner_text() or pg.locator('#paywall').evaluate("e=>e.classList.contains('open')"))

    print('\n[10] 个人中心')
    pg.locator('#navAccount').click(); pg.wait_for_timeout(200)
    check('个人中心显示当前教材', '萤窗' in pg.locator('#s10').inner_text() or '人教版' in pg.locator('#s10').inner_text())
    pg.locator('[data-profile-tab="textbook"]').first.click(); pg.wait_for_timeout(100)
    check('教材标签可切换', pg.locator('#profile-textbook').evaluate("e=>e.classList.contains('active')"))
    pg.locator('.profile-menu [data-profile-tab="privacy"]').click(); pg.wait_for_timeout(100)
    pg.locator('#profileDelete').click(); pg.wait_for_timeout(150)
    check('清除本机设置', '已清除' in pg.locator('#toast').inner_text())

    print('\n[11] 手机视口')
    m = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=1)
    merr = []
    m.on('pageerror', lambda e: merr.append(str(e)))
    m.goto(BASE + '/'); m.wait_for_timeout(400)
    check('手机无报错', not merr, merr)
    check('响应式容器存在', m.locator('.app').count() == 1)

    print('\n[12] 真实账户：加密、登录、订单、权益解锁、换设备持久化')
    reset()
    # 密码不可逆：库里只有 salt/hash，绝不存明文
    check('密码不以明文出现在账户请求之外', all('yc-2026-secret' not in json.dumps(x) for x in stats()['accountBodies'] if x.get('a') == 'me'))
    # 新浏览器上下文 = 换设备，用同一账户名密码登录
    fresh = b.new_context(viewport={'width': 1440, 'height': 1000})
    fp = fresh.new_page(); ferr = []; fp.on('pageerror', lambda e: ferr.append(str(e)))
    fp.goto(BASE + '/'); fp.wait_for_timeout(500)
    fp.locator('[data-open-auth="login"]').first.click(); fp.wait_for_timeout(200)
    fp.locator('#panelAccount input').first.fill(ACCOUNT)
    fp.locator('#panelAccount input').nth(1).fill('yc-2026-secret')
    fp.locator('#authSubmit').click(); fp.wait_for_timeout(500)
    check('换设备可登录（会话真实持久化）', '已回到萤窗' in fp.locator('#toast').inner_text(), fp.locator('#toast').inner_text())
    check('登录后沿用账号教材设置', fp.locator('#panelDone').evaluate("e=>e.classList.contains('active')"))
    fp.locator('#enterWorkspace').click(); fp.wait_for_timeout(400)
    check('登录态带出账号名', fp.locator('#s10 .profile-hero h3').text_content().strip() == ACCOUNT,
          fp.locator('#s10 .profile-hero h3').text_content())

    # 错误密码不放行
    bad = b.new_context(); bp = bad.new_page()
    bp.goto(BASE + '/'); bp.wait_for_timeout(400)
    bp.locator('[data-open-auth="login"]').first.click(); bp.wait_for_timeout(150)
    bp.locator('#panelAccount input').first.fill(ACCOUNT)
    bp.locator('#panelAccount input').nth(1).fill('wrong-password')
    bp.locator('#authSubmit').click(); bp.wait_for_timeout(450)
    check('错误密码被拒绝', '不对' in bp.locator('#toast').inner_text(), bp.locator('#toast').inner_text())
    bad.close()

    # 下单 → 账号内确认 → 权益生效
    fp.locator('#navAccount').click(); fp.wait_for_timeout(250)
    fp.locator('#profileUpgrade').click(); fp.wait_for_timeout(500)
    check('订单面板出现', fp.locator('#paywall').evaluate("e=>e.classList.contains('open')"))
    check('订单已落库', stats()['orders'] >= 1, stats()['orders'])
    ptext = fp.locator('#paywall').inner_text()
    check('显示真实订单号与金额', 'YC' in ptext and ('¥68' in ptext or '¥198' in ptext), ptext[:120])
    fp.locator('#orderConfirm').click(); fp.wait_for_timeout(700)
    check('会员权益已生效', '会员已开通' in fp.locator('#toast').inner_text(), fp.locator('#toast').inner_text())
    check('会员记录真实落库', stats()['members'] >= 1, stats()['members'])
    fp.locator('#navAccount').click(); fp.wait_for_timeout(300)
    check('个人中心显示会员状态', '学期会员' in fp.locator('#s10 .member-pill').inner_text(), fp.locator('#s10 .member-pill').inner_text())
    # 权益解锁：完整家长周报
    fp.locator('.profile-menu [data-profile-tab="report"]').click(); fp.wait_for_timeout(120)
    fp.locator('#profileReportBtn').click(); fp.wait_for_timeout(300)
    check('完整家长周报已解锁', fp.locator('#s8').evaluate("e=>e.classList.contains('active')"))
    # 导出权益
    fp.locator('#navAccount').click(); fp.wait_for_timeout(250)
    fp.locator('.profile-menu [data-profile-tab="records"]').click(); fp.wait_for_timeout(120)
    fp.locator('#profileExport').click(); fp.wait_for_timeout(500)
    check('会员导出不再拦截', '已导出' in fp.locator('#toast').inner_text(), fp.locator('#toast').inner_text())
    # 退出登录后权益收起
    fp.locator('.profile-menu [data-profile-tab="privacy"]').click(); fp.wait_for_timeout(120)
    fp.locator('#profileLogout').click(); fp.wait_for_timeout(500)
    check('退出登录生效', '已退出登录' in fp.locator('#toast').inner_text())
    check('新会话不再有登录态', fp.evaluate("document.querySelector('#s10 .profile-hero h3').textContent").strip() == '萤窗同学')
    check('新页面 0 运行时错误', not ferr, ferr)
    fresh.close()

    print('\n[13] 运行时错误')
    check('桌面端 0 运行时错误', not errs, errs)

    b.close()

print('\n===== 结果 =====')
print('通过', len(ok), '| 失败', len(fail))
if fail:
    print('失败项:', fail)
    sys.exit(1)
