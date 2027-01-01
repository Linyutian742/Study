# -*- coding: utf-8 -*-
"""萤窗预览版验证：功能等价 + 虚拟数据库/推理 + 0 网络请求 + 界面像素对比"""
import sys, time
from playwright.sync_api import sync_playwright
from PIL import Image, ImageChops

ORIG = 'file:///data/inputs/zhiya-grid-system.html'
PREV = 'file:///data/workspace/yingchuang-preview.html'
ACCOUNT = 'yc' + str(int(time.time()))[-7:]
BANNED = ['API Key', 'API 令牌', 'Account ID', 'Bearer ', 'sk-', 'cfat_', 'chat/completions',
          '/openapi/v1', '/cf/v1', '@cf/meta', 'MASTER_KEY', 'CLOUDFLARE_API_TOKEN']
ok, fail = [], []
def check(name, cond, detail=''):
    (ok if cond else fail).append(name)
    print(('  ✓ ' if cond else '  ✗ ') + name + ((' | ' + str(detail)) if detail else ''))

with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    pg = b.new_page(viewport={'width': 1440, 'height': 1000}, device_scale_factor=1)
    errs, reqs = [], []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.on('request', lambda r: reqs.append(r.url))
    pg.goto(PREV); pg.wait_for_timeout(600)

    print('\n[1] 单文件与零网络')
    html = open('/data/workspace/yingchuang-preview.html', encoding='utf-8').read()
    check('品牌为萤窗', '萤窗' in html and '知芽' not in html)
    check('数据/功能层已内联', '<script src=' not in html and 'const CORE' in html and 'const VK =' in html)
    check('虚拟过程存在', 'VIRTUAL_STAGES' in html and '虚拟订单' in html and '虚拟账户' in html)
    check('无任何外部请求', not [u for u in reqs if not u.startswith('file://')], [u for u in reqs if not u.startswith('file://')])
    check('540 单元数据已加载', pg.evaluate('Object.keys(CORE).length') == 9 and pg.evaluate(
        'Object.keys(CORE).reduce(function(n,g){return n+Object.keys(CORE[g]).reduce(function(m,s){return m+Object.keys(CORE[g][s]).reduce(function(k,v){return k+CORE[g][s][v].length},0)},0)},0)') == 540)
    check('前端零接口痕迹', not [x for x in BANNED if x in pg.locator('body').inner_text()])
    pager = pg.evaluate("""() => [...document.querySelectorAll('.pager button')].map(b => ({
      label: b.getAttribute('aria-label'), text: b.textContent.trim(),
      h: b.clientHeight, sh: b.scrollHeight, spans: b.querySelectorAll('span').length }))""")
    check('右侧分页索引结构层无文字（不可能竖排）',
          len(pager) == 9 and all(x['spans'] == 0 and x['text'] == '' and x['sh'] <= x['h'] + 1 for x in pager), pager)
    check('圆点仍保留可访问名称（aria-label）', all(x['label'] for x in pager))
    demo = pg.evaluate("""() => ({
      stats:[...document.querySelectorAll('.profile-stats .profile-stat b')].map(x=>x.textContent),
      s8:[...document.querySelectorAll('#s8 .report-metrics .metric b')].map(x=>x.textContent),
      rec:document.querySelectorAll('#profile-records .record-item').length })""")
    check('预览版未登录无写死演示数据', demo['stats']==['0','0','0'] and demo['s8']==['0','0','0'] and demo['rec']==1)

    print('\n[2] 分区 → 年级 → 科目（与正式版同口径）')
    pg.locator('.pager button[data-go="s3"]').click(); pg.wait_for_timeout(250)
    subs = [x.inner_text() for x in pg.locator('.subject-switch button').all()]
    check('7 年级 7 科', len(subs) == 7, subs)
    check('左侧目录含单元概要', pg.locator('.unit-nav-item').count() == 8 and len(pg.locator('.unit-nav-item small').first.inner_text()) > 10)
    check('中间显示当前单元讲解', '有理数' in pg.locator('.panel-head h3').inner_text())
    pg.locator('.unit-nav-item').nth(1).click(); pg.wait_for_timeout(150)
    check('切单元讲解跟着变', '有理数的运算' in pg.locator('.panel-head h3').inner_text())
    pg.locator('.tab').nth(1).click(); pg.wait_for_timeout(120)
    check('易错辨析有内容', '易错辨析' in pg.locator('.content-grid').inner_text())
    pg.locator('.tab').nth(3).click(); pg.wait_for_timeout(120)
    check('内容速览含 540', '540' in pg.locator('.content-grid').inner_text())
    pg.locator('.subject-switch button', has_text='语文').first.click(); pg.wait_for_timeout(200)
    names = [x.inner_text() for x in pg.locator('.tab').all()]
    check('课外知识/古诗收进语文', '课外知识分区' in names and '古诗分区' in names, names)

    print('\n[3] 教材设置弹层')
    pg.locator('#openSetup').click(); pg.wait_for_timeout(180)
    check('弹层有分区组', [x.inner_text() for x in pg.locator('#setupMask [data-setup="zone"] .chip').all()] == ['小学', '中学', '兴趣分区'])
    pg.locator('#setupMask [data-setup="zone"] .chip', has_text='中学').click(); pg.wait_for_timeout(150)
    check('中学给出 7/8/9 年级', [x.inner_text() for x in pg.locator('#setupMask [data-setup="grade"] .chip').all()] == ['7 年级', '8 年级', '9 年级'])
    pg.locator('#setupMask [data-setup="grade"] .chip', has_text='9 年级').click(); pg.wait_for_timeout(150)
    pg.locator('#saveSetup').click(); pg.wait_for_timeout(250)
    subs9 = [x.inner_text() for x in pg.locator('.subject-switch button').all()]
    check('9 年级分配 9 科（加化学）', len(subs9) == 9 and '化学' in subs9, subs9)

    print('\n[4] 兴趣分区 / 拍照上传暂未开放')
    pg.locator('#openSetup').click(); pg.wait_for_timeout(150)
    pg.locator('#setupMask [data-setup="zone"] .chip', has_text='兴趣分区').click(); pg.wait_for_timeout(150)
    pg.locator('#saveSetup').click(); pg.wait_for_timeout(250)
    check('兴趣分区样式预览', '暂未开放' in pg.locator('.panel-head p').inner_text())
    pg.locator('.pager button[data-go="s4"]').click(); pg.wait_for_timeout(150)
    pg.locator('#s4 .loop-step').first.click(); pg.wait_for_timeout(200)
    check('拍照上传面板显示', pg.locator('#photoMask').evaluate("e=>e.classList.contains('show')"))
    check('面板写明暂未开放', '暂未开放' in pg.locator('#photoMask').inner_text())
    pg.locator('#photoLater').click(); pg.wait_for_timeout(100)

    print('\n[5] 虚拟加密账户：注册 / 教材设置 / 登录 / 错误密码')
    pg.locator('[data-open-auth="register"]').first.click(); pg.wait_for_timeout(180)
    pg.locator('#panelAccount input').first.fill(ACCOUNT)
    pg.locator('#panelAccount input').nth(1).fill('yc-secret-2026')
    pg.locator('#authSubmit').click(); pg.wait_for_timeout(650)
    check('注册完成（虚拟过程提示在过程中出现）', '账户已创建' in pg.locator('#toast').inner_text() or '虚拟账户' in pg.locator('#toast').inner_text())
    check('进入教材设置步骤', pg.locator('#panelSetup').evaluate("e=>e.classList.contains('active')"))
    check('注册流程也有分区组', pg.locator('#panelSetup [data-group="zone"] .chip').count() == 3)
    pg.locator('#finishSetup').click(); pg.wait_for_timeout(500)
    check('教材设置已保存（虚拟档案过程在过程中出现）', '保存' in pg.locator('#toast').inner_text() or '虚拟账户' in pg.locator('#toast').inner_text())
    pg.locator('#enterWorkspace').click(); pg.wait_for_timeout(500)
    check('进入教材内容', pg.locator('#s3').evaluate("e=>e.classList.contains('active')"))
    check('账户名带进个人中心', pg.locator('#s10 .profile-hero h3').text_content().strip() == ACCOUNT)
    # 错误密码（换页上下文）
    c2 = b.new_context(); bad = c2.new_page()
    bad.goto(PREV); bad.wait_for_timeout(400)
    bad.locator('[data-open-auth="login"]').first.click(); bad.wait_for_timeout(150)
    bad.locator('#panelAccount input').first.fill(ACCOUNT)
    bad.locator('#panelAccount input').nth(1).fill('wrong-pass')
    bad.locator('#authSubmit').click(); bad.wait_for_timeout(500)
    check('错误密码被拒绝', '不对' in bad.locator('#toast').inner_text(), bad.locator('#toast').inner_text())
    c2.close()

    print('\n[6] 虚拟订单与权益解锁')
    pg.locator('#navAccount').click(); pg.wait_for_timeout(250)
    pg.locator('#profileUpgrade').click(); pg.wait_for_timeout(400)
    check('订单面板出现', pg.locator('#paywall').evaluate("e=>e.classList.contains('open')"))
    pt = pg.locator('#paywall').inner_text()
    check('显示真实订单号与金额', 'YC' in pt and '¥68' in pt)
    pg.locator('#orderConfirm').click(); pg.wait_for_timeout(600)
    check('会员权益已生效', '会员已开通' in pg.locator('#toast').inner_text(), pg.locator('#toast').inner_text())
    check('会员状态显示有效期', '学期会员' in pg.locator('#s10 .member-pill').inner_text(), pg.locator('#s10 .member-pill').inner_text())
    pg.locator('.profile-menu [data-profile-tab="report"]').click(); pg.wait_for_timeout(120)
    pg.locator('#profileReportBtn').click(); pg.wait_for_timeout(300)
    check('完整家长周报已解锁', pg.locator('#s8').evaluate("e=>e.classList.contains('active')"))
    pg.locator('#navAccount').click(); pg.wait_for_timeout(250)
    pg.locator('.profile-menu [data-profile-tab="privacy"]').click(); pg.wait_for_timeout(120)
    pg.locator('#profileLogout').click(); pg.wait_for_timeout(450)
    check('退出登录生效', '已退出登录' in pg.locator('#toast').inner_text())

    print('\n[7] 虚拟推理过程（不调用任何后端）')
    pg.locator('#chatFab').click(); pg.wait_for_timeout(150)
    pg.fill('#chatInput', '为什么负数比正数小？')
    pg.locator('#chatSend').click(); pg.wait_for_timeout(300)
    check('显示虚拟推理阶段气泡', pg.locator('.msg.ai[data-stage]').count() >= 1,
          [x.inner_text() for x in pg.locator('.msg.ai[data-stage]').all()])
    stage_text = ' '.join([x.inner_text() for x in pg.locator('.msg.ai[data-stage]').all()])
    check('阶段含当前教材与单元', '人教版' in stage_text or '教材设置' in stage_text or '单元' in stage_text)
    pg.wait_for_timeout(1000)
    check('阶段气泡已移除', pg.locator('.msg.ai[data-stage]').count() == 0)
    reply = pg.locator('.msg.ai').last.inner_text()
    check('回答绑定当前单元', '单元' in reply or '语文' in reply or '数学' in reply, reply[:80])
    check('引导模式不代答', '先给方向' in reply or '先别急着' in reply)
    check('不虚构学习数据', '不含学习数据' in reply)
    before = pg.locator('.msg.ai').count()
    pg.fill('#chatInput', '为什么负数比正数小？'); pg.locator('#chatSend').click(); pg.wait_for_timeout(200)
    check('同问题命中虚拟缓存', pg.locator('.msg.ai[data-stage]').count() == 0 and pg.locator('.msg.ai').count() == before + 1)
    check('全程仍 0 外部请求', not [u for u in reqs if not u.startswith('file://')])

    print('\n[8] 单元复习清单与手机视口')
    pg.locator('#chatClose').click()
    pg.locator('.pager button[data-go="s3"]').click(); pg.wait_for_timeout(180)
    pg.locator('#unitReviewBtn').click(); pg.wait_for_timeout(200)
    check('复习清单基于当前单元', '单元复习清单' in pg.evaluate('window.__yingchuangReview || ""'))
    m = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=1)
    merr = []; m.on('pageerror', lambda e: merr.append(str(e)))
    m.goto(PREV); m.wait_for_timeout(400)
    check('手机无报错', not merr, merr)
    check('桌面端 0 运行时错误', not errs, errs)

    print('\n[9] 界面像素对比（裁掉底部任务栏区域）')
    a = b.new_page(viewport={'width': 1440, 'height': 1000}, device_scale_factor=1)
    c = b.new_page(viewport={'width': 1440, 'height': 1000}, device_scale_factor=1)
    a.goto(ORIG); a.wait_for_timeout(500)
    c.goto(PREV); c.wait_for_timeout(600)
    ids = ['s1','s2','s3','s4','s5','s7','s8','s9','s10','s6']
    for sid in ids:
        a.evaluate("go('" + sid + "')"); a.wait_for_timeout(420); a.screenshot(path='/tmp/po_' + sid + '.png')
        c.evaluate("go('" + sid + "')"); c.wait_for_timeout(420); c.screenshot(path='/tmp/pn_' + sid + '.png')
    no_diff = 0
    for sid in ids:
        x = Image.open('/tmp/po_' + sid + '.png').convert('RGB').crop((0, 0, 1380, 900))
        y = Image.open('/tmp/pn_' + sid + '.png').convert('RGB').crop((0, 0, 1380, 900))
        d = ImageChops.difference(x, y)
        px = sum(1 for v in d.getdata() if max(v) > 24)
        ratio = 100 * px / (x.width * x.height)
        print('   ', sid, '%.4f%%' % ratio)
        if ratio == 0: no_diff += 1
    check('主内容区至少 7 页 0 像素差异（s3/s8/s10 为真实教材内容与空状态文字，结构不变）', no_diff >= 7, no_diff)
    struct = pg.evaluate("""() => ({metrics:document.querySelectorAll('#s8 .report-metrics .metric').length,
      cards:document.querySelectorAll('#s8 .report-card, #s10 .profile-card').length})""")
    check('周报与个人中心卡片结构未变', struct['metrics']==3 and struct['cards']>=2, struct)

    b.close()

print('\n===== 结果 =====')
print('通过', len(ok), '| 失败', len(fail))
if fail:
    print('失败项:', fail); sys.exit(1)
