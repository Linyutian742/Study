/* =========================================================================
   萤窗 · 功能层
   - 不改动任何静态 HTML / CSS：只接管交互、动态填充现有控件
   - 教材数据来自 shared.js 的 CORE（最新版人教版 / 统编 540 个单元）
   - 分区 → 年级 → 科目（顶部切换）→ 上下册 → 单元目录 → 讲解与辨析
   - 课外知识、古诗装在语文里；兴趣分区与拍照上传批改作业为「暂未开放」
   - 唯一网络请求：同源中性 /ask，前端不显露任何接口信息
   - 只存教材设置与本地演示账号，不写任何学习行为数据
   ========================================================================= */
(function () {
  'use strict';

  const $ = s => document.querySelector(s);
  const $$ = s => Array.prototype.slice.call(document.querySelectorAll(s));
  const has = s => typeof window[s] !== 'undefined';
  /* shared.js 用 const 声明 CORE —— 全局词法绑定，不在 window 上 */
  const DATA = (typeof CORE !== 'undefined') ? CORE : {};
  const LS = 'yingchuang.settings.v1';
  const CN = ['一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const ZONES = [
    { id: 'primary', name: '小学', grades: [1, 2, 3, 4, 5, 6] },
    { id: 'middle', name: '中学', grades: [7, 8, 9] },
    { id: 'interest', name: '兴趣分区', grades: [] }
  ];
  const EXTRA = [
    { id: 'extra', name: '课外知识分区', tag: '课', color: '#76501d', items: [['百科漫游', '十万个为什么式条目'], ['名著导读', '整本书阅读地图'], ['传统文化', '节气、民俗与礼仪']] },
    { id: 'poem', name: '古诗分区', tag: '诗', color: '#a94327', items: [['唐诗精选', '按题材与诗人分辑'], ['宋词入门', '词牌与名篇'], ['古文观止', '短章与注释']] }
  ];
  const PLAY = [['科学小实验', '在家能做的观察与记录'], ['编程思维', '不写代码的逻辑启蒙'], ['生活中的数学', '超市、时间与测量']];

  /* ---------- 状态：教材设置 + 本地演示账号 ---------- */
  function load() {
    try { return JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { return {}; }
  }
  function save() {
    try { localStorage.setItem(LS, JSON.stringify(S)); } catch (e) { }
  }
  const S = Object.assign({
    zone: 'middle', grade: 7, vol: '七上', subject: '数学', unit: 0, tab: 0,
    account: '', loggedIn: false, guide: true
  }, load());
  if (S.zone === 'primary' && S.grade > 6) { S.grade = 6; S.vol = '六上'; }
  if (S.zone === 'middle' && S.grade < 7) { S.grade = 7; S.vol = '七上'; }

  /* 真实账户态：由数据库会话回填，不在前端保存密码 */
  const U = { loggedIn: false, name: '', member: { plan: 'free', name: '免费体验', active: false, until: 0 },
    entitlements: { report: false, print: false, multi: false, export: false, freeExports: 3 },
    orders: [], exports: 0 };
  async function api(a, payload) {
    try {
      const r = await fetch('/u', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({ a: a }, payload || {}))
      });
      return await r.json();
    } catch (e) { return { ok: false, why: 'offline' }; }
  }
  function hydrate(d) {
    if (!d || !d.ok) return;
    U.loggedIn = true; U.name = d.name || '';
    U.member = d.member || U.member;
    U.entitlements = d.entitlements || U.entitlements;
    U.orders = d.orders || []; U.exports = d.exports || 0;
    const t = d.textbook;
    if (t) {
      S.zone = t.zone || 'middle'; S.grade = Number(t.grade) || 7;
      S.vol = t.vol || ''; S.subject = t.subject || ''; clamp(); save();
    }
    refreshProfile();
  }
  const money = c => '¥' + (c / 100);

  const gradeLabel = g => CN[g - 1] + '年级';
  const zoneName = () => (ZONES.find(z => z.id === S.zone) || ZONES[0]).name;
  const subs = g => Object.keys(DATA[String(g)] || {});
  const vols = (g, s) => Object.keys((DATA[String(g)] || {})[s] || {});
  const units = () => (((DATA[String(S.grade)] || {})[S.subject] || {})[S.vol] || []);
  const volLabel = v => {
    if (v === '结业回顾') return '结业回顾';
    if (/全$/.test(v)) return v[0] + '年级全一册';
    const m = { '一': '一', '二': '二', '三': '三', '四': '四', '五': '五', '六': '六', '七': '七', '八': '八', '九': '九' };
    return (m[v[0]] || v[0]) + '年级' + (v[1] === '上' ? '上册' : v[1] === '下' ? '下册' : '');
  };
  const bookLabel = () => '人教版 · ' + volLabel(S.vol) + (S.subject === '语文' || S.subject === '道德与法治' || S.subject === '历史' ? '（统编·人教社）' : '');
  const currentUnit = () => units()[S.unit] || ['', ''];

  function clamp() {
    const ss = subs(S.grade);
    if (ss.indexOf(S.subject) < 0) S.subject = ss[0] || '语文';
    const vv = vols(S.grade, S.subject);
    if (vv.indexOf(S.vol) < 0) S.vol = vv[0] || '';
    const n = units().length;
    if (S.unit >= n) S.unit = 0;
    if (S.unit < 0) S.unit = 0;
  }

  /* ---------- 接管：清掉原演示脚本绑在元素上的监听，保留节点与样式 ---------- */
  function take(sel) {
    const el = $(sel); if (!el) return null;
    const c = el.cloneNode(true);
    el.replaceWith(c);
    return c;
  }
  function toast(t) { if (has('showToast')) window.showToast(t); }
  function goto(id) { if (has('go')) window.go(id); }

  /* ================= 教材设置弹层：分区 → 年级 → 册次 ================= */
  /* 复用现有 .setup-step / .modal-chips / .chip / .setup-group 样式，不新增 CSS */
  function chipRow(arr, active) {
    return arr.map(x => '<button class="chip' + (x === active ? ' active' : '') + '">' + x + '</button>').join('');
  }
  function buildModalSetup() {
    const right = $('#setupMask .modal-right'); if (!right) return;
    const steps = $$('#setupMask .modal-chips');
    if (!right.querySelector('[data-setup="zone"]')) {
      if (steps[0]) steps[0].setAttribute('data-setup', 'grade');
      if (steps[1]) steps[1].setAttribute('data-setup', 'volume');
      const step = document.createElement('div');
      step.className = 'setup-step';
      step.innerHTML = '<span class="step-num">0</span><div><b>分区</b><span>先选分区，再选年级，进入教材内容后分配科目</span></div>';
      const chips = document.createElement('div');
      chips.className = 'modal-chips'; chips.setAttribute('data-setup', 'zone');
      const head = right.querySelector('.modal-head');
      head.after(step); step.after(chips);
    }
    const zoneChips = right.querySelector('[data-setup="zone"]');
    const gradeChips = right.querySelector('[data-setup="grade"]');
    const volChips = right.querySelector('[data-setup="volume"]');
    if (!gradeChips || !volChips || !zoneChips) return;
    zoneChips.innerHTML = chipRow(ZONES.map(z => z.name), zoneName());
    const z = ZONES.find(x => x.id === S.zone) || ZONES[0];
    gradeChips.innerHTML = chipRow(z.grades.map(g => g + ' 年级'), S.grade + ' 年级');
    /* 册次按当前年级实际开设科目与册别生成 */
    const vlist = [];
    subs(S.grade).forEach(s => vols(S.grade, s).forEach(v => { if (vlist.indexOf(v) < 0) vlist.push(v); }));
    volChips.innerHTML = chipRow(vlist.map(v => '人教版 · ' + volLabel(v)), '人教版 · ' + volLabel(S.vol));

    zoneChips.onclick = e => {
      const c = e.target.closest('.chip'); if (!c) return;
      zoneChips.querySelectorAll('.chip').forEach(x => x.classList.remove('active')); c.classList.add('active');
      const zz = ZONES.find(x => x.name === c.textContent.trim()) || ZONES[0];
      S.zone = zz.id;
      if (zz.grades.length) { S.grade = zz.grades[0]; S.vol = ''; }
      clamp(); save(); buildModalSetup();
    };
    gradeChips.onclick = e => {
      const c = e.target.closest('.chip'); if (!c) return;
      gradeChips.querySelectorAll('.chip').forEach(x => x.classList.remove('active')); c.classList.add('active');
      S.grade = parseInt(c.textContent.trim(), 10) || 7; S.vol = ''; S.unit = 0;
      clamp(); save(); buildModalSetup();
    };
    volChips.onclick = e => {
      const c = e.target.closest('.chip'); if (!c) return;
      volChips.querySelectorAll('.chip').forEach(x => x.classList.remove('active')); c.classList.add('active');
      const t = c.textContent.trim();
      S.vol = vlist.find(v => t === '人教版 · ' + volLabel(v)) || S.vol;
      /* 册别决定后，尽量保留一个该册确实存在的科目 */
      if (vols(S.grade, S.subject).indexOf(S.vol) < 0) S.subject = subs(S.grade).find(s => vols(S.grade, s).indexOf(S.vol) >= 0) || S.subject;
      S.unit = 0; clamp(); save();
    };
  }

  /* ================= 注册流程里的教材设置（分区 → 年级 → 册次） ================= */
  function buildAuthSetup() {
    const grid = $('#panelSetup .setup-grid'); if (!grid) return;
    if (!grid.querySelector('[data-group="zone"]')) {
      const g = document.createElement('div');
      g.className = 'setup-group';
      g.innerHTML = '<div class="setup-group-head"><span class="step-num">0</span><div><b>分区</b><span>先选分区，再选年级；科目进入教材内容后分配</span></div></div>' +
        '<div class="modal-chips" data-group="zone"></div>';
      grid.prepend(g);
    }
    const zoneChips = grid.querySelector('[data-group="zone"]');
    const gradeChips = grid.querySelector('[data-group="grade"]');
    const volChips = grid.querySelector('[data-group="volume"]');
    if (!zoneChips || !gradeChips || !volChips) return;
    zoneChips.innerHTML = chipRow(ZONES.map(z => z.name), zoneName());
    const z = ZONES.find(x => x.id === S.zone) || ZONES[0];
    gradeChips.innerHTML = chipRow(z.grades.map(g => g + ' 年级'), S.grade + ' 年级');
    const vlist = [];
    subs(S.grade).forEach(s => vols(S.grade, s).forEach(v => { if (vlist.indexOf(v) < 0) vlist.push(v); }));
    volChips.innerHTML = chipRow(vlist.map(v => '人教版 · ' + volLabel(v)), '人教版 · ' + volLabel(S.vol));
    const sum = $('#setupSummary'); if (sum) sum.textContent = bookLabel();
    /* 原演示脚本也监听了 [data-group] 的 chip，这里在冒泡结束后统一校正汇总文案 */
    grid.addEventListener('click', e => {
      if (!e.target.closest('.chip')) return;
      setTimeout(() => { const s = $('#setupSummary'); if (s) s.textContent = bookLabel(); }, 0);
    });

    zoneChips.onclick = e => {
      const c = e.target.closest('.chip'); if (!c) return;
      zoneChips.querySelectorAll('.chip').forEach(x => x.classList.remove('active')); c.classList.add('active');
      const zz = ZONES.find(x => x.name === c.textContent.trim()) || ZONES[0];
      S.zone = zz.id; if (zz.grades.length) { S.grade = zz.grades[0]; S.vol = ''; }
      clamp(); save(); buildAuthSetup();
    };
    gradeChips.onclick = e => {
      const c = e.target.closest('.chip'); if (!c) return;
      gradeChips.querySelectorAll('.chip').forEach(x => x.classList.remove('active')); c.classList.add('active');
      S.grade = parseInt(c.textContent.trim(), 10) || 7; S.vol = ''; S.unit = 0;
      clamp(); save(); buildAuthSetup();
    };
    volChips.onclick = e => {
      const c = e.target.closest('.chip'); if (!c) return;
      volChips.querySelectorAll('.chip').forEach(x => x.classList.remove('active')); c.classList.add('active');
      const t = c.textContent.trim();
      S.vol = vlist.find(v => t === '人教版 · ' + volLabel(v)) || S.vol;
      if (vols(S.grade, S.subject).indexOf(S.vol) < 0)
        S.subject = subs(S.grade).find(s => vols(S.grade, s).indexOf(S.vol) >= 0) || S.subject;
      S.unit = 0; clamp(); save();
      if (sum) sum.textContent = bookLabel();
    };
  }

  /* ================= 工作台：学科 / 单元 / 讲解 ================= */
  function renderSubjects() {
    const box = $('.subject-switch'); if (!box) return;
    const list = subs(S.grade);
    box.innerHTML = list.map(s => '<button' + (s === S.subject ? ' class="active"' : '') + '>' + s + '</button>').join('');
    box.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      box.querySelectorAll('button').forEach(x => x.classList.remove('active')); b.classList.add('active');
      S.subject = b.textContent.trim(); S.unit = 0; S.tab = 0; clamp(); save();
      renderWorkspace(); toast('已切换到' + S.subject + '，年级和上下册保持不变。');
    };
  }
  function renderUnits() {
    const nav = $('.unit-nav'); if (!nav) return;
    const list = units();
    nav.innerHTML = list.map((u, i) =>
      '<button class="unit-nav-item' + (i === S.unit ? ' active' : '') + '"><span class="idx">' +
      String(i + 1).padStart(2, '0') + '</span><span><b>' + u[0] + '</b><small>' + u[1] + '</small></span></button>').join('');
    const st = $('.sidebar-title span'); if (st) st.textContent = String(list.length ? S.unit + 1 : 0).padStart(2, '0') + ' / ' + String(list.length).padStart(2, '0');
    nav.onclick = e => {
      const b = e.target.closest('.unit-nav-item'); if (!b) return;
      nav.querySelectorAll('.unit-nav-item').forEach(x => x.classList.remove('active')); b.classList.add('active');
      S.unit = Array.prototype.indexOf.call(nav.children, b); S.tab = 0; save(); renderPanel();
    };
  }
  function notes() {
    if (!has('unitNotes')) return [];
    const list = units(), u = currentUnit();
    return window.unitNotes(u, S.subject, S.grade, list[S.unit - 1], list[S.unit + 1]);
  }
  function tabNames() {
    const base = ['单元讲解', '易错辨析', '教材口径与衔接', '内容速览', '换个说法'];
    if (S.subject === '语文') EXTRA.forEach(x => base.push(x.name));
    return base;
  }
  function extraPanel(id) {
    const x = EXTRA.find(e => e.id === id);
    const grid = '<div class="content-grid">' + x.items.map(p =>
      '<div class="content-card"><h4>' + p[0] + '</h4><p>' + p[1] + '</p>' +
      '<div class="warn">样式预览 · 暂未开放，点击上方单元讲解返回教材内容。</div></div>').join('') + '</div>';
    return grid;
  }
  function renderPanel() {
    const u = currentUnit(), list = units(), tabs = $('.tabs');
    if (!tabs) return;
    const names = tabNames();
    if (S.tab >= names.length) S.tab = 0;
    tabs.innerHTML = names.map((n, i) => '<button class="tab' + (i === S.tab ? ' active' : '') + '">' + n + '</button>').join('');
    tabs.onclick = e => {
      const b = e.target.closest('.tab'); if (!b) return;
      S.tab = Array.prototype.indexOf.call(tabs.children, b); save(); renderPanel();
    };
    const head = $('.panel-head');
    if (head) {
      const pill = head.querySelector('.pill'), h3 = head.querySelector('h3'), p = head.querySelector('p');
      if (pill) pill.textContent = S.vol + ' · ' + String(S.unit + 1).padStart(2, '0') + ' / ' + list.length;
      if (h3) h3.textContent = u[0] || '本册暂无单元';
      if (p) p.textContent = u[1] || '';
    }
    const crumb = $('.work-crumb');
    if (crumb) {
      const b = crumb.querySelector('b'), sp = crumb.querySelector('span');
      if (b) b.textContent = bookLabel();
      if (sp) sp.textContent = zoneName() + ' · ' + gradeLabel(S.grade) + ' · ' + S.subject + ' · ' + (u[0] || '本册目录');
    }
    const grid = $('.content-grid'); if (!grid) return;
    function fill(leftTitle, leftHtml, rightTitle, rightHtml) {
      grid.innerHTML = '<div class="content-card"><h4>' + leftTitle + '</h4>' + leftHtml + '</div>' +
        '<div class="content-card"><h4>' + rightTitle + '</h4>' + rightHtml + '</div>';
    }
    const nts = notes();
    const idx = S.tab;
    if (idx >= 5) {
      const x = EXTRA[idx - 5];
      grid.innerHTML = '<div class="content-card"><h4>' + x.name + '</h4><p>装在「' + zoneName() + ' · ' + gradeLabel(S.grade) + ' · 语文」里面，当前为样式预览，暂未开放。</p>' +
        '<div class="warn">点任意条目会提示「暂未开放」。</div></div>' +
        '<div class="content-card"><h4>分区条目</h4><ul>' + x.items.map(p => '<li>' + p[0] + '：' + p[1] + '</li>').join('') + '</ul></div>';
      grid.onclick = () => toast('暂未开放：' + x.name + '还在搭建中。');
      return;
    }
    grid.onclick = null;
    if (idx === 0) fill('当前单元讲解',
      '<p>' + (u[1] || '') + '</p><div class="warn">教材目录与页码以人教社电子课本为准；本页只有教材内容，不含学习数据。</div>',
      '内容要点', '<ul>' + (u[1] || '').split(/[；;]/).filter(x => x.trim().length > 3).slice(0, 5).map(x => '<li>' + x.trim() + '</li>').join('') + '</ul>');
    else if (idx === 1) fill('易错辨析',
      '<p>以下为教材内容层面的易混辨析，不是学习记录。</p><div class="warn">教材内容 · 非学习数据</div>',
      '本单元三条辨析', '<ul>' + nts.map(n => '<li><b>' + n.t + '</b>：' + n.s + '</li>').join('') + '</ul>');
    else if (idx === 2) fill('教材口径与衔接',
      '<p>' + bookLabel() + '；' + zoneName() + ' · ' + gradeLabel(S.grade) + ' · ' + S.subject + '。</p>' +
      '<div class="warn">九年级地理 / 生物学为八年级结业考回看，不是九年级新授课。</div>',
      '前后单元衔接', '<ul><li>本册共 ' + list.length + ' 个单元，当前第 ' + (S.unit + 1) + ' 个。</li>' +
      '<li>上一单元：' + (list[S.unit - 1] ? list[S.unit - 1][0] : '本册起始') + '</li>' +
      '<li>下一单元：' + (list[S.unit + 1] ? list[S.unit + 1][0] : '本册收束') + '</li></ul>');
    else if (idx === 3) fill('内容速览',
      '<p>全学段 ' + totalUnits() + ' 个教材单元；本年级开设 ' + subs(S.grade).length + ' 科；本册 ' + list.length + ' 个单元。</p>' +
      '<div class="warn">0 条学习数据：网页只含教材单元讲解内容。</div>',
      '本年级科目', '<ul>' + subs(S.grade).map(s => '<li>' + s + ' · ' + vols(S.grade, s).map(volLabel).join(' / ') + '</li>').join('') + '</ul>');
    else fill('换个说法',
      '<p>用更日常的话说：' + (u[1] || '').replace(/；/g, '。').replace(/、/g, '、') + '</p>',
      '可以这样想', '<ul><li>先弄清「' + (u[0] || '') + '」在讲哪一类内容。</li><li>再对照易错辨析，看哪两条内容线容易混。</li><li>最后回到目录，看它在上下册里的位置。</li></ul>');
  }
  function totalUnits() {
    let n = 0; Object.keys(DATA).forEach(g => Object.keys(DATA[g]).forEach(s => Object.keys(DATA[g][s]).forEach(v => { n += DATA[g][s][v].length; }))); return n;
  }
  function renderWorkspace() {
    clamp();
    if (S.zone === 'interest') {
      const nav = $('.unit-nav');
      if (nav) {
        nav.innerHTML = PLAY.map((p, i) => '<button class="unit-nav-item' + (i === S.unit ? ' active' : '') + '"><span class="idx">' +
          String(i + 1).padStart(2, '0') + '</span><span><b>' + p[0] + '</b><small>' + p[1] + '</small></span></button>').join('');
        nav.onclick = () => toast('暂未开放：兴趣分区还在搭建中。');
      }
      const box = $('.subject-switch'); if (box) box.innerHTML = '<button class="active">兴趣分区</button>';
      const head = $('.panel-head'); if (head) {
        head.querySelector('h3').textContent = '兴趣分区';
        head.querySelector('p').textContent = '兴趣拓展与动手探究 · 样式预览，暂未开放。';
      }
      const grid = $('.content-grid');
      if (grid) grid.innerHTML = '<div class="content-card"><h4>样式预览</h4><p>兴趣分区目前只有样式，点左侧任意条目会提示「暂未开放」。</p><div class="warn">不含学习数据。</div></div>' +
        '<div class="content-card"><h4>条目</h4><ul>' + PLAY.map(p => '<li>' + p[0] + '：' + p[1] + '</li>').join('') + '</ul></div>';
      const tabs = $('.tabs'); if (tabs) tabs.innerHTML = '<button class="tab active">兴趣分区</button>';
      const crumb = $('.work-crumb'); if (crumb) { crumb.querySelector('b').textContent = '兴趣分区 · 样式预览'; crumb.querySelector('span').textContent = '暂未开放'; }
      return;
    }
    renderSubjects(); renderUnits(); renderPanel();
    const saved = $('.saved-state'); if (saved) saved.textContent = S.loggedIn ? '教材已同步' : '本机已保存';
  }

  /* ================= 登录 / 注册 / 教材设置流程 ================= */
  function wireAuth() {
    const submit = take('#authSubmit');
    if (submit) submit.onclick = async () => {
      const box = $('#panelAccount');
      const inputs = box ? box.querySelectorAll('input') : [];
      const name = inputs[0] ? inputs[0].value.trim() : '';
      const pw = inputs[1] ? inputs[1].value : '';
      const mode = (typeof authMode !== 'undefined' ? authMode : 'login');
      if (mode === 'register') toast('正在创建加密账户…');
      else toast('正在验证账户…');
      const r = await api(mode === 'register' ? 'register' : 'login', { name: name, pw: pw });
      if (!r.ok) {
        toast(r.why === 'exists' ? '这个账户名已经有人用了，换一个试试。' :
          r.why === 'credential' ? '账户名或密码不对，再试一次。' :
          r.why === 'format' ? '账户名至少 2 个字，密码至少 6 位。' : '暂时没能完成，请稍后再试。');
        return;
      }
      hydrate(r);
      if (mode === 'register') { buildAuthSetup(); if (has('setFlow')) window.setFlow('setup'); }
      else {
        if (has('setFlow')) window.setFlow(r.textbook ? 'done' : 'setup');
        if (!r.textbook) buildAuthSetup();
      }
      toast(mode === 'register' ? '账户已创建，接着完成教材设置。' : '已回到萤窗。');
    };
    const back = take('#backAccount'); if (back) back.onclick = () => { if (has('setFlow')) window.setFlow('account'); };
    const finish = take('#finishSetup');
    if (finish) finish.onclick = async () => {
      toast('正在把教材设置保存到账户…');
      const r = await api('textbook', { zone: S.zone, grade: S.grade, vol: S.vol, subject: S.subject });
      if (!r.ok) { toast('暂时没能保存，请稍后再试。'); return; }
      S.loggedIn = true; save();
      const sum = $('#setupSummary'); if (sum) sum.textContent = bookLabel();
      if (has('setFlow')) window.setFlow('done');
      toast('教材设置已保存到账户，换设备登录也会沿用。');
    };
    const enter = take('#enterWorkspace');
    if (enter) enter.onclick = async () => {
      if (has('closeAuthPanel')) window.closeAuthPanel();
      const r = await api('me'); hydrate(r);
      goto('s3'); renderWorkspace(); toast('已进入教材内容。');
    };
  }

  /* ================= 教材设置弹层按钮 ================= */
  function wireSetup() {
    ['#openSetup', '#openSetupSide'].forEach(sel => {
      const b = take(sel); if (b) b.onclick = () => { buildModalSetup(); if (has('openModal')) window.openModal(); };
    });
    ['#closeSetup', '#cancelSetup'].forEach(sel => { const b = take(sel); if (b) b.onclick = () => { if (has('closeModal')) window.closeModal(); }; });
    const saveBtn = take('#saveSetup');
    if (saveBtn) saveBtn.onclick = () => {
      clamp(); save(); if (has('closeModal')) window.closeModal();
      renderWorkspace(); goto('s3'); toast('教材设置已保存，后续将默认使用该教材。');
    };
    const mask = $('#setupMask');
    if (mask) mask.addEventListener('click', e => { if (e.target === mask && has('closeModal')) window.closeModal(); });
  }

  /* ================= 单元复习清单（复用原有付费墙） ================= */
  function wireReview() {
    const b = take('#unitReviewBtn'); if (!b) return;
    b.onclick = () => {
      const u = currentUnit(), nts = notes();
      const text = '萤窗 · 单元复习清单\n' + bookLabel() + ' / ' + S.subject + '\n' + (u[0] || '') + '\n' +
        '内容：' + (u[1] || '') + '\n辨析：' + nts.map(n => n.t).join('、') + '\n（教材内容，不含学习数据）';
      if (!U.entitlements.print) needMember();
      toast(U.entitlements.print ? '已按当前单元生成完整复习清单。' : '已生成示例复习清单，完整导出与打印为会员权益。');
      window.__yingchuangReview = text;
    };
  }

  /* ================= 拍照上传批改作业：只有样式，暂未开放 ================= */
  function buildPhotoPanel() {
    if ($('#photoMask')) return $('#photoMask');
    const mask = document.createElement('div');
    mask.className = 'modal-mask'; mask.id = 'photoMask';
    mask.innerHTML = '<div class="modal">' +
      '<div class="modal-left"><div><span class="pill">拍照上传批改作业</span>' +
      '<h3>先把入口和样式放好</h3>' +
      '<p>拍下作业后自动定位到对应教材单元，是后续要做的功能；现在点进去只显示「暂未开放」。</p></div>' +
      '<p>教材目录与内容以人教社电子课本为准。</p></div>' +
      '<div class="modal-right"><div class="modal-head"><div><h3>拍照 / 上传作业</h3>' +
      '<p>把作业拍清楚，框住题目区域；识别与批改尚未开放。</p></div>' +
      '<button class="close" id="closePhoto" aria-label="关闭">×</button></div>' +
      '<div class="setup-step"><span class="step-num">1</span><div><b>选择图片</b><span>上传区域为样式演示，暂不可用</span></div></div>' +
      '<div class="modal-chips"><button class="chip" style="cursor:not-allowed;opacity:.55">＋ 拍照 / 选择图片</button></div>' +
      '<div class="setup-step"><span class="step-num">2</span><div><b>功能状态</b><span>暂未开放</span></div></div>' +
      '<div class="content-card"><h4>暂未开放</h4><p>作业上传与批改还在搭建中，入口与上传样式已放好。现在可以先逛小学 / 中学的教材单元。</p>' +
      '<div class="warn">暂未开放 · 不会保存任何图片或学习记录。</div></div>' +
      '<div class="modal-actions"><button class="btn btn-ghost" id="photoLater">知道了</button></div></div></div>';
    $('.app').appendChild(mask);
    mask.addEventListener('click', e => { if (e.target === mask) mask.classList.remove('show'); });
    const close = () => mask.classList.remove('show');
    mask.querySelector('#closePhoto').onclick = close;
    mask.querySelector('#photoLater').onclick = close;
    return mask;
  }
  function wirePhoto() {
    const mask = buildPhotoPanel();
    const step = $('#s4 .loop-step:first-child');
    if (step) { step.style.cursor = 'pointer'; step.onclick = () => mask.classList.add('show'); }
  }

  /* ================= AI 答疑：唯一网络请求 /ask ================= */
  const history = [];
  const inflight = new Map(), recent = new Map();
  function addMsg(text, role) {
    const el = document.createElement('div'); el.className = 'msg ' + role; el.textContent = text;
    const box = $('#chatMessages'); box.appendChild(el); box.scrollTop = box.scrollHeight;
    history.push({ role: role === 'user' ? 'user' : 'assistant', content: text });
    if (history.length > 6) history.shift();
  }
  function ctx() {
    const u = currentUnit();
    return {
      stage: zoneName() + ' · ' + gradeLabel(S.grade),
      subs: subs(S.grade), book: '人教版 / 统编（人教社）', vol: volLabel(S.vol),
      unit: u[0] || '', text: u[1] || '', guide: S.guide ? 'on' : 'off'
    };
  }
  async function ask(q) {
    const key = JSON.stringify([q, ctx().unit, ctx().vol, S.grade, S.subject]);
    if (recent.has(key)) { addMsg(recent.get(key), 'ai'); return; }
    if (inflight.has(key)) return inflight.get(key);
    const task = (async () => {
      try {
        const r = await fetch('/ask', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: q, history: history.slice(-6), ctx: ctx() })
        });
        const d = await r.json();
        const reply = d && d.reply ? String(d.reply) : '暂时没能回答，请稍等几秒再问一次。';
        addMsg(reply, 'ai'); recent.set(key, reply);
        setTimeout(() => recent.delete(key), 60000);
      } catch (e) {
        addMsg('暂时没能回答，请稍等几秒再问一次。', 'ai');
      }
    })().finally(() => inflight.delete(key));
    inflight.set(key, task); return task;
  }
  function send() {
    const input = $('#chatInput'); if (!input) return;
    const q = input.value.trim(); if (!q) return;
    input.value = ''; addMsg(q, 'user'); ask(q);
  }
  function wireChat() {
    const sendBtn = take('#chatSend'), input = take('#chatInput'), quick = take('.chat-quick');
    if (sendBtn) sendBtn.onclick = send;
    if (input) input.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); send(); } };
    if (quick) quick.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      const q = b.dataset.prompt; addMsg(q, 'user'); ask(q);
    };
    const note = $('.chat-note'); if (note) note.textContent = '回答会结合当前教材单元，先给思路，不直接代做。';
  }

  /* 原界面里写死的演示学习数据（错题 12 / 复测 9 / 待复习 3、示例周报、演示记录）
     不属于任何账户。统一改成空状态：未登录与刚登录都不显示虚构的学习行为数据。
     只改渲染后的文本，不动 HTML / CSS / 布局结构，教材单元讲解（静态教材内容）照常展示。 */
  function neutralizeDemoData() {
    const ZERO = '0';
    document.querySelectorAll('.profile-stats .profile-stat b').forEach(b => b.textContent = ZERO);
    document.querySelectorAll('#s8 .report-metrics .metric b, #profile-report .report-metrics .metric b')
      .forEach(b => b.textContent = ZERO);
    const emptyRows = ['暂无记录。', '暂无记录，尚未产生复习进展。', '暂无记录时，这里不生成沟通建议。'];
    document.querySelectorAll('#s8 .report-list .report-row span, #profile-report .report-list .report-row span')
      .forEach((el, i) => el.textContent = emptyRows[i % emptyRows.length]);
    const pill = document.querySelector('#s8 .report-head .pill');
    if (pill) pill.textContent = '家长周报 · 暂无数据';
    const period = document.querySelector('#s8 .report-head p');
    if (period) period.textContent = '暂无统计周期 · 0 条学习数据';
    const recDesc = document.querySelector('#profile-records .desc');
    if (recDesc) recDesc.textContent = '暂无错题与复习记录。网页只含教材单元讲解内容，不记录学习行为数据。';
    const recList = document.querySelector('#profile-records .record-list');
    if (recList) recList.innerHTML = '<div class="record-item"><div><b>暂无记录</b>' +
      '<span>还没有录入错题或完成复测；这里不会出现演示数据。</span></div>' +
      '<span class="status-tag">0 条</span></div>';
    const del = document.querySelector('#profileDelete');
    if (del) del.textContent = '清除本机设置';
    const s10sub = document.querySelector('#s10 .section-sub');
    if (s10sub) s10sub.textContent = '登录后可查看当前教材、会员状态与数据管理。未登录时先完成登录或注册；教材讲解内容无需登录即可阅读。';
  }

  /* ================= 会员订单与权益：真实落库 ================= */
  let PAYWALL_HTML = '', pendingOrder = null;
  function hideOrderPanel() { const p = $('#paywall'); if (p) p.classList.remove('open'); }
  function planFromText(t) { return /年卡|家庭/.test(t) ? 'family' : 'semester'; }
  function showOrderPanel(r) {
    const p = $('#paywall'); if (!p) return;
    const o = r.order;
    const label = o.plan === 'family' ? '家庭年卡' : '学期会员';
    const mode = r.mode === 'gateway' ? '已生成支付通道下单参数，等待回调确认' : '账号内确认（演示支付通道未配置）';
    p.innerHTML = '<button class="paywall-close" id="orderClose" aria-label="关闭">×</button>' +
      '<span class="pill">订单已创建</span>' +
      '<h3>' + label + ' · ' + money(o.amount) + '</h3>' +
      '<p>订单号 ' + o.id + '；' + mode + '。确认后会员权益立即生效，到期时间写入账户。</p>' +
      '<button class="btn btn-primary" id="orderConfirm">确认开通</button>' +
      '<button class="btn btn-ghost" id="orderCancel">稍后再说</button>' +
      '<div class="paywall-note">权益：完整家长周报、导出与打印复习卷、长期复习记录；不含提分承诺。</div>';
    p.classList.add('open');
    p.onclick = async e => {
      const id = e.target.id;
      if (id === 'orderClose' || id === 'orderCancel') { hideOrderPanel(); return; }
      if (id !== 'orderConfirm' || !pendingOrder) return;
      toast('正在确认订单并开通权益…');
      const d = await api('pay', { order: pendingOrder.id });
      if (!d.ok) { toast('暂时没能开通，请稍后再试。'); return; }
      U.member = d.member; U.entitlements = d.entitlements;
      const me = await api('me'); hydrate(me);
      hideOrderPanel(); refreshProfile();
      toast('会员已开通，完整权益现在就能用。');
    };
  }
  async function startOrder(plan) {
    if (!U.loggedIn) { if (has('openAuth')) window.openAuth('register'); toast('先创建账户，再开通会员。'); return; }
    const r = await api('order', { plan: plan });
    if (!r.ok) { toast('暂时没能创建订单，请稍后再试。'); return; }
    pendingOrder = r.order;
    U.orders = [r.order].concat(U.orders || []);
    showOrderPanel(r);
  }
  function needMember() {
    hideOrderPanel();
    startOrder('semester');
    toast('这项属于会员权益，可以先看看开通方案。');
  }
  async function tryExport(fn) {
    const r = await api('use');
    if (r.allowed === false) { needMember(); toast('本月免费导出已用完。'); return; }
    fn(); toast(r.left !== undefined ? '已导出，本月还可免费导出 ' + r.left + ' 次。' : '已导出。');
  }

  /* ================= 个人中心：设置、导出、隐私 ================= */
  function download(name, text) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function exportText(title) {
    const u = currentUnit();
    return '萤窗 · ' + title + '\n' + bookLabel() + '\n' + zoneName() + ' · ' + gradeLabel(S.grade) + ' · ' + S.subject + '\n' +
      '本册共 ' + units().length + ' 个单元；当前单元：' + (u[0] || '') + '\n' + (u[1] || '') + '\n' +
      '教材内容，不含学习行为数据。\n';
  }
  function refreshProfile() {
    const hero = $('#s10 .profile-hero');
    if (!hero) return;
    const h3 = hero.querySelector('h3'), p = hero.querySelector('p'), pill = hero.querySelector('.member-pill');
    if (h3) h3.textContent = U.loggedIn ? U.name : '萤窗同学';
    if (p) p.innerHTML = '当前教材：' + bookLabel() + '<br>' + zoneName() + ' · ' + gradeLabel(S.grade) + ' · ' + S.subject + '，学科可随时切换。';
    if (pill) pill.textContent = U.member.active
      ? U.member.name + ' · 有效至 ' + new Date(U.member.until).toLocaleDateString('zh-CN')
      : '免费体验 · 未开通会员';
    const cur = $('#s10 .member-box h4');
    if (cur) cur.textContent = U.member.active ? '当前：' + U.member.name : '当前为免费体验';
  }
  function wireProfile() {
    PAYWALL_HTML = ($('#paywall') || {}).innerHTML || '';
    const map = {
      '#profileUpgrade': () => startOrder('semester'),
      '#profileEditTextbook': () => { buildModalSetup(); if (has('openModal')) window.openModal(); },
      '#profileEditTextbook2': () => { buildModalSetup(); if (has('openModal')) window.openModal(); },
      '#profileExport': () => tryExport(() => download('萤窗-复习记录.txt', window.__yingchuangReview || exportText('复习记录'))),
      '#profileReportBtn': () => { if (U.entitlements.report) goto('s8'); else needMember(); },
      '#profileReportExport': () => tryExport(() => download('萤窗-家长周报.txt', exportText('家长周报'))),
      '#profileDelete': () => { VDB_NOOP(); },
      '#profileLogout': async () => {
        await api('logout'); U.loggedIn = false; U.name = '';
        U.member = { plan: 'free', name: '免费体验', active: false, until: 0 };
        U.entitlements = { report: false, print: false, multi: false, export: false, freeExports: 3 };
        if (has('closeAuthPanel')) window.closeAuthPanel();
        goto('s1'); refreshProfile(); toast('已退出登录，本机教材设置仍保留。');
      }
    };
    Object.keys(map).forEach(sel => { const b = take(sel); if (b) b.onclick = map[sel]; });
    refreshProfile();
    /* 会员方案页与个人中心里的开通按钮：登录时直接下单，未登录仍走注册 */
    document.addEventListener('click', e => {
      const b = e.target.closest('#s7 [data-open-auth="register"], #s10 [data-open-auth="register"]');
      if (!b || !U.loggedIn) return;
      e.stopPropagation(); e.preventDefault();
      startOrder(planFromText(b.textContent));
    }, true);
    /* 查看完整报告：按权益放行 */
    const full = take('#openPaywall');
    if (full) full.onclick = () => { if (U.entitlements.report) { goto('s8'); toast('完整家长周报已解锁。'); } else needMember(); };
  }
  function VDB_NOOP() {
    try { localStorage.removeItem(LS); } catch (e) { }
    toast('已清除本机教材设置与演示记录，未产生学习数据。');
  }

  /* ================= 导航进入时刷新 ================= */
  function wireNav() {
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-go]'); if (!b) return;
      const id = b.dataset.go;
      if (id === 's3') setTimeout(renderWorkspace, 0);
      if (id === 's10') setTimeout(() => {
        const hero = $('#s10 .profile-hero p');
        if (hero) hero.innerHTML = '当前教材：' + bookLabel() + '<br>' + zoneName() + ' · ' + gradeLabel(S.grade) + ' · ' + S.subject + '，学科可随时切换。';
      }, 0);
      if (id === 's6') setTimeout(buildAuthSetup, 0);
    }, true);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { const m = $('#photoMask'); if (m) m.classList.remove('show'); }
    });
  }

  /* ================= 启动 ================= */
  function boot() {
    clamp();
    wireAuth(); wireSetup(); wireReview(); wirePhoto(); wireChat(); wireProfile(); wireNav();
    neutralizeDemoData();
    buildModalSetup(); buildAuthSetup(); renderWorkspace();
    api('me').then(d => { hydrate(d); renderWorkspace(); refreshProfile(); });
    const sum = $('#setupSummary'); if (sum) sum.textContent = bookLabel();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
