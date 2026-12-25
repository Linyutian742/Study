/* =========================================================================
   bridge.js — 小芽问答桥接层
   前端只保留一条同源中性消息通道；
   配置、凭证与全部处理逻辑都在服务端。
   ========================================================================= */
var Q_PATH = '/ask';

const _z$=id=>document.getElementById(id);
function esc(t){return String(t==null?'':t).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')}
function nl2html(t){
  return esc(t).split(/\n/).map(function(l){
    var m=l.match(/^\s*[-•]\s+(.*)$/);return m?'<li>'+m[1]+'</li>':l;
  }).join('<br>').replace(/(<li>.*?<\/li>)(<br>)?/g,'$1');
}
function toast(t){var e=_z$('toast');if(!e)return;e.textContent=t;e.classList.add('on');clearTimeout(e._t);e._t=setTimeout(function(){e.classList.remove('on')},3200)}

/* 手机版使用；电脑版脚本稍后会以同名函数声明覆盖 */
function cur(){return DATA[G][S][U]||['','','']}
function curKp(){return cur()[0]}

/* 兼容保留：旧入口的空实现，防止误触报错 */
function loadCfg(){}
function syncForm(){}
function renderEpCard(){var e=_z$('epCard');if(e)e.innerHTML=''}
function renderEpTable(){}
function probeAll(){}
function backendProbe(){}
function checkBackend(){return Promise.resolve()}
function openSettings(){}
function closeSettings(){}
function openSheet(){}
function closeSheet(){}
function useProxyBase(){}
function switchProvider(){}
function saveCfg(){}
function setLed(){var e=_z$('led');if(e)e.className='led'}
function setConn(st){var d=_z$('mBadge')&&_z$('mBadge').querySelector('.conn-dot');if(d)d.className='conn-dot'+(st==='ok'?' ok':st==='err'?' err':'')}
function goDesktop(){try{sessionStorage.setItem('zhiya_desktop','1')}catch(e){}location.href='ai-learning-design.html?desktop=1'}

function pushMsg(role,html){
  var inner=document.querySelector('.m-top')?' inner':'';
  var d=document.createElement('div');d.className='msg '+role+inner;
  var head='<span class="who">小芽 · AI 伙伴</span>';
  d.innerHTML=(role==='a'&&String(html).indexOf('小芽 · AI 伙伴')<0?head:'')+html;
  var c=_z$('chat');c.appendChild(d);c.scrollTop=c.scrollHeight;return d;
}
function chatHistory(){
  var out=[];
  _z$('chat').querySelectorAll('.msg').forEach(function(m){
    var t=m.textContent.replace(/^小芽 · AI 伙伴( · [^·]*)?/,'').trim();
    if(t&&t.indexOf('…')<0&&t.indexOf('正在')<0&&t.indexOf('暂时没能回答')<0&&t.indexOf('已加载')<0)
      out.push({role:m.classList.contains('u')?'user':'assistant',content:t});
  });
  return out.slice(-6);
}
function aiReply(){return '小芽暂时没能回答，请稍等几秒再问一次。'
  +'<br><br><span style="color:#98A2BC;font-size:11px">（教材内容版 · 无学习数据）</span>'}
function initialChat(){return [['a','已加载最新版人教版 / 统编（人教社）教材单元讲解内容。<br><br>当前在看 <b>'
  +G+' 年级 · '+S+'</b> 的「'+curKp()+'」；可以直接就这个单元的内容提问。']]}
function initChat(){_z$('chat').innerHTML='';initialChat().forEach(function(m){pushMsg(m[0],m[1])})}

function ctxOf(){
  var u=cur();
  return {g:G,s:S,vol:u[2]||'',unit:u[0],text:u[1],stage:STAGES[G],
          subs:GRADE_SUBS[G],book:BOOK_TEXT[S],guide:'on'};
}
async function askAI(q){
  pushMsg('u',esc(q));
  var h=pushMsg('a','<span class="typing"><i></i><i></i><i></i></span> 正在结合「'+esc(curKp())+'」思考…');
  try{
    var r=await fetch(Q_PATH,{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({q:q,history:chatHistory(),ctx:ctxOf()})});
    var j=await r.json(),t=String((j&&j.reply)||'').trim();
    if(!t)throw new Error('busy');
    h.innerHTML='<span class="who">小芽 · AI 伙伴</span>'+nl2html(t);
    setConn('ok');
  }catch(e){
    h.innerHTML='<span class="who">小芽 · AI 伙伴</span>'+aiReply();
    setConn('err');
  }
  _z$('chat').scrollTop=_z$('chat').scrollHeight;
}
function sendAsk(){var i=_z$('askInput');if(!i)return;var q=i.value.trim();if(!q)return;i.value='';askAI(q)}
function quickAsk(q){if(typeof setTab==='function')setTab('ai');var i=_z$('askInput');if(i){i.value=q;sendAsk()}}
function searchKP(term){
  term=String(term||'').trim();if(!term)return;
  for(var g=1;g<=9;g++)for(var si=0;si<Object.keys(DATA[g]).length;si++){
    var s=Object.keys(DATA[g])[si],us=DATA[g][s];
    for(var ui=0;ui<us.length;ui++){
      if(us[ui][0].indexOf(term)>=0||us[ui][1].indexOf(term)>=0||s.indexOf(term)>=0){
        G=g;S=s;U=ui;K=0;
        if(typeof switchView==='function')switchView('v-work');
        if(typeof renderAll==='function')renderAll();
        return;
      }
    }
  }
  if(typeof pushMsg==='function')pushMsg('a','没有在 1–9 年级教材单元里找到「'+esc(term)+'」。');
}
(function bind(){
  var a=_z$('askInput');if(a)a.addEventListener('keydown',function(e){if(e.key==='Enter')sendAsk()});
  var g=_z$('globalSearch');if(g)g.addEventListener('keydown',function(e){if(e.key==='Enter')searchKP(e.target.value)});
})();
