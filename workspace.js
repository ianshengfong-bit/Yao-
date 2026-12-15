import {createFieldHome} from './capture-view.js';
import {enableSwipeDone} from './swipe.js';
import {enhanceItemForm} from './item-form.js';
enableSwipeDone();
enhanceItemForm();
/* YAO redesigned field workspace. Pure DOM enhancement to the existing YAO app.
   No Firestore calls and no modifications to administrative forms. */
(() => {
  'use strict';
  const system = document.getElementById('system');
  const nav = document.getElementById('nav');
  const app = document.getElementById('app');
  if (!system || !nav || !app || window.__YAO_NEXT_LOADED__) return;
  window.__YAO_NEXT_LOADED__ = true;
  const next = document.createElement('div');
  let draft = '';
  let revealObserver;
  let dataDirty = true;
  let restoreInputFocus = false;
  let restoreCursor = null;
  const dayNames = '日一二三四五六';
  const isLogged = () => !system.classList.contains('hidden');
  const page = () => nav.querySelector('.nav-item.active')?.dataset.page || '';
  const isField = () => isLogged() && page() !== 'administration';
  const esc = x => String(x ?? '').replace(/[&<>"']/g, c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const dateShort = x => x ? String(x).slice(5).replace('-','/') : '未排日期';
  const weekday = d => ['週日','週一','週二','週三','週四','週五','週六'][d.getDay()];
  const today = () => {const d=new Date();return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`};
  const navNames = {dashboard:['⌂','今天'],records:['▤','工作紀錄'],projects:['◇','我的案場'],calendar:['▦','行事曆'],reminders:['◉','提醒中心'],administration:['▧','工程行政'],logistics:['▣','進料／出貨'],people:['♙','人員安排'],inspection:['◎','查驗'],inbox:['▥','隨手記']};
  const stored = key => {try{return localStorage.getItem(key)}catch{return null}};
  const save = (key, value) => {try{localStorage.setItem(key,value)}catch{}};
  // New key for the 2026-10 dark redesign so every device starts dark once.
  const themeKey='YAO_THEME_2026';
  const themeMedia=matchMedia('(prefers-color-scheme: dark)');
  const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');
  // 預設跟著手機／電腦的日夜設定；自己切過就記住你的選擇。
  let theme=stored(themeKey)||'system';
  if (!['system','light','dark'].includes(theme)) theme='system';
  function syncTheme(){
    const resolved=theme==='system'?(themeMedia.matches?'dark':'light'):theme;
    document.body.dataset.yaoTheme=resolved;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content',resolved==='dark'?'#0f1318':'#f3f4f6');
    document.querySelectorAll('[data-next-theme]').forEach(b=>{b.classList.toggle('selected',b.dataset.nextTheme===theme);b.setAttribute('aria-pressed',String(b.dataset.nextTheme===theme));});
  }
  themeMedia.addEventListener?.('change',syncTheme);
  function renderNavigation(){
    if (nav.dataset.yaoNext) return;
    nav.dataset.yaoNext='1';
    const all=new Map([...nav.querySelectorAll('.nav-item[data-page]')].map(b=>[b.dataset.page,b]));
    for(const [key,b] of all){
      const [glyph,title]=navNames[key]||['•',key];
      const count=[...b.querySelectorAll('.nav-count')];
      b.replaceChildren();
      const s=document.createElement('span');s.className='next-nav-symbol';s.textContent=glyph;
      const t=document.createElement('span');t.className='next-nav-title';t.textContent=title;
      b.append(s,t,...count);b.title=title;
    }
    nav.replaceChildren();
    const fieldLabel=document.createElement('div');fieldLabel.className='field-nav-label';fieldLabel.textContent='工務工作區';nav.append(fieldLabel);
    const group = document.createElement('div');group.className='next-main-links';
    for(const key of ['dashboard','records','projects','calendar','reminders'])if(all.has(key))group.append(all.get(key));
    nav.append(group);
    const other=document.createElement('details');other.className='next-more';other.id='nextMore';
    other.open=stored('YAO_NEXT_MORE')==='true';
    const summary=document.createElement('summary');summary.innerHTML='<span class="next-nav-symbol">▧</span><span class="next-nav-title">其他工務</span><span class="next-arrow">⌄</span>';other.append(summary);
    for(const key of ['logistics','people','inspection','inbox'])if(all.has(key))other.append(all.get(key));
    other.addEventListener('toggle',()=>save('YAO_NEXT_MORE',other.open?'true':'false'));
    nav.append(other);
    const sep=document.createElement('div');sep.className='next-nav-divider';sep.textContent='行政工作區';nav.append(sep);
    if(all.has('administration'))nav.append(all.get('administration'));
    const brand=system.querySelector('.sidebar .brand');
    if(brand){
      const logo=brand.querySelector('.logo');if(logo)logo.textContent='Y';
      const name=brand.querySelector('strong');if(name)name.textContent='YAO';
      const cap=brand.querySelector('span');if(cap)cap.textContent='我的工作空間';
      let toggle=brand.querySelector('#nextCollapse');
      if(!toggle){toggle=document.createElement('button');toggle.id='nextCollapse';toggle.type='button';toggle.textContent='‹';toggle.title='收合／展開';toggle.setAttribute('aria-label','收合或展開選單');brand.append(toggle);
        toggle.addEventListener('click',()=>{document.body.classList.toggle('next-compact');save('YAO_NEXT_COLLAPSE',String(document.body.classList.contains('next-compact')))});}
    }
    if(stored('YAO_NEXT_COLLAPSE')==='true')document.body.classList.add('next-compact');
    const bottom=system.querySelector('.sidebar-bottom');
    if(bottom){
      const switcher=document.createElement('div');switcher.className='next-theme-control';
      switcher.innerHTML='<span>外觀</span><div class="next-theme-modes" role="group" aria-label="外觀主題"><button type="button" data-next-theme="light" title="日間">☀</button><button type="button" data-next-theme="system" title="自動">◐</button><button type="button" data-next-theme="dark" title="夜間">☾</button></div>';
      switcher.addEventListener('click',e=>{const btn=e.target.closest('[data-next-theme]');if(!btn)return;theme=btn.dataset.nextTheme;save(themeKey,theme);syncTheme()});
      bottom.insertBefore(switcher,bottom.firstChild);
      const caption=bottom.querySelector('small');if(caption)caption.textContent='YAO';
    }
    syncTheme();
  }
  function realBridge(){
    try{
      const api=window.YaoWorkspace;
      if(api?.listItems && api?.listProjects)return {items:api.listItems(true)||[],projects:api.listProjects()||[]};
    }catch(e){}
    return null;
  }
  function domRows(card){
    return [...(card?.querySelectorAll('.list-row')||[])].map(el=>{
      const title=el.querySelector('.list-main strong')?.textContent?.trim()||'';
      const meta=el.querySelector('.compact-item-meta')?.textContent?.trim()||'';
      const note=el.querySelector('.compact-item-note')?.textContent?.trim()||'';
      const action=el.querySelector('button[onclick*="editItem"]')?.getAttribute('onclick')||'';
      const id=action.match(/editItem\(['"]([^'"\)]*)/)?.[1]||'';
      let parts=meta.split('・');const m=(parts[0]||'').split('｜');const proj=(m.length>1?m.slice(1).join('｜'):m[0]||'').trim();
      return {id,title,meta,note,project:proj,dateText:(parts[1]||'').trim(),type:el.querySelector('.tag')?.textContent?.trim()||'',done:false};
    }).filter(x=>x.title);
  }
  function sourceSnapshot(){
    const bridge=realBridge();
    if(bridge){
      const pMap=new Map(bridge.projects.map(p=>[String(p.id),p]));
      const work=bridge.items.map(i=>({...i,project:pMap.get(String(i.projectId))?.name||'未指定案場',dateText:[dateShort(i.date),i.time||''].filter(Boolean).join(' ')}));
      const now=today();
      const active=work.filter(i=>!i.done);
      const order=(a,b)=>`${a.date||''} ${a.time||''}`.localeCompare(`${b.date||''} ${b.time||''}`);
      return {today:active.filter(x=>x.date===now).sort(order),next:active.filter(x=>x.date>now).sort(order),late:active.filter(x=>x.date&&x.date<now).sort(order),recent:[...work].sort((a,b)=>order(b,a)).slice(0,7),projects:(()=>{const counts=new Map();for(const x of work){const k=String(x.projectId),c=counts.get(k)||{open:0,done:0};if(x.done)c.done++;else c.open++;counts.set(k,c)}return bridge.projects.filter(p=>!p.archived).map(p=>({...p,...(counts.get(String(p.id))||{open:0,done:0})}))})(), pending:active.length,projectTotal:bridge.projects.filter(p=>!p.archived).length};
    }
    const stats=[...app.querySelectorAll(':scope > .grid.stats .stat-value')].map(x=>+(x.textContent||'').replace(/[^\d]/g,'')||0);
    const cards=[...app.querySelectorAll('.dashboard-work-grid > .card')];
    const todayRows=domRows(cards[0]),nextRows=domRows(cards[1]);
    const all=[...todayRows,...nextRows].filter((x,i,a)=>a.findIndex(y=>y.id?y.id===x.id:y.title===x.title&&y.meta===x.meta)===i);
    const names=[...new Set(all.map(x=>x.project).filter(Boolean))];
    return {today:todayRows,next:nextRows,late:[],recent:all,projects:names.map(name=>({name})),pending:stats[1]||0,projectTotal:stats[3]||0,reminderCount:stats[2]||0};
  }
  function openPage(name){ const target=nav.querySelector(`.nav-item[data-page="${name}"]`); target?.click(); }
  function recordRow(i,kind='normal'){
    const date=i.dateText||[dateShort(i.date),i.time||''].filter(Boolean).join(' ');
    return `<div class="next-record"><span class="next-record-mark ${kind}" aria-hidden="true"></span><div class="next-record-body"><strong>${esc(i.title)}</strong><small>${esc(i.project||'未指定案場')}${i.type?' <span class="next-dot">·</span> '+esc(i.type):''}</small></div><span class="next-record-date">${esc(date)}</span><button class="next-row-open" type="button" data-next-edit="${esc(i.id||'')}" title="編輯工作" aria-label="編輯 ${esc(i.title)}">↗</button></div>`;
  }
  function recordRows(rows,empty,kind){return rows.length?rows.slice(0,5).map(i=>recordRow(i,kind)).join(''):`<div class="next-empty">${esc(empty)}</div>`}
  const fieldHome=createFieldHome(next,openPage);
  function layout(){fieldHome.render({restoreFocus:restoreInputFocus,restoreCursor});restoreInputFocus=false;restoreCursor=null;}

  let mobileBar, menuToggle, menuBackdrop;
  function setupMobileNavigation(){
    mobileBar=document.createElement('nav');mobileBar.className='next-mobile-nav';mobileBar.setAttribute('aria-label','主要導覽');
    // 手機底部 5 格：今天／案場／＋記錄／查驗／更多（其餘功能在更多選單裡）
    for(const key of ['dashboard','projects']){
      const b=document.createElement('button');b.type='button';b.dataset.mobilePage=key;
      b.innerHTML=`<span aria-hidden="true">${navNames[key][0]}</span><small>${navNames[key][1]}</small>`;
      b.addEventListener('click',()=>{openPage(key);closeMenu()});mobileBar.append(b);
    }
    const plus=document.createElement('button');plus.type='button';plus.className='yh-nav-plus';
    plus.innerHTML='<span aria-hidden="true">＋</span><small>記錄</small>';
    plus.setAttribute('aria-label','快速記錄');
    plus.addEventListener('click',()=>{closeMenu(false);if(window.YaoWorkCamera?.openQuickMenu)window.YaoWorkCamera.openQuickMenu();else window.openInboxModal?.()});
    mobileBar.append(plus);
    const inspection=document.createElement('button');inspection.type='button';inspection.dataset.mobilePage='inspection';
    inspection.innerHTML=`<span aria-hidden="true">${navNames.inspection[0]}</span><small>${navNames.inspection[1]}</small>`;
    inspection.addEventListener('click',()=>{openPage('inspection');closeMenu()});mobileBar.append(inspection);
    menuToggle=document.createElement('button');menuToggle.type='button';menuToggle.innerHTML='<span aria-hidden="true">☰</span><small>更多</small>';
    menuToggle.setAttribute('aria-label','開啟更多選單');menuToggle.setAttribute('aria-expanded','false');menuToggle.setAttribute('aria-controls','nav');
    menuToggle.addEventListener('click',()=>{
      if(document.body.classList.contains('next-menu-open'))closeMenu();
      else{document.body.classList.add('next-menu-open');menuToggle.setAttribute('aria-expanded','true');nav.querySelector('.nav-item.active')?.focus();}
    });mobileBar.append(menuToggle);system.append(mobileBar);
    menuBackdrop=document.createElement('button');menuBackdrop.type='button';menuBackdrop.className='next-menu-backdrop';menuBackdrop.setAttribute('aria-label','關閉更多選單');menuBackdrop.addEventListener('click',closeMenu);system.append(menuBackdrop);
    nav.addEventListener('click',e=>{if(e.target.closest('.nav-item'))closeMenu(false)});
    document.addEventListener('keydown',e=>{if(e.key==='Escape')closeMenu();});
  }
  function closeMenu(focus=true){
    const wasOpen=document.body.classList.contains('next-menu-open');document.body.classList.remove('next-menu-open');
    menuToggle?.setAttribute('aria-expanded','false');if(wasOpen&&focus)menuToggle?.focus();
  }
  function syncMobileNavigation(p){
    mobileBar?.querySelectorAll('[data-mobile-page]').forEach(b=>{b.classList.toggle('selected',b.dataset.mobilePage===p);if(b.dataset.mobilePage===p)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');});
    menuToggle?.classList.toggle('selected',!['dashboard','projects','inspection'].includes(p));
  }

  let renderPending=false;
  function sync(){
    const logged=isLogged();document.body.classList.toggle('yao-next',logged);
    const work=isField();document.body.classList.toggle('yao-next-field',work);
    const p=page();document.body.dataset.yaoNextPage=p;
    syncMobileNavigation(p);
    if(!logged){fieldHome.reset();draft='';next.replaceChildren();next.dataset.built='';document.body.classList.remove('next-menu-open');}
    const title=document.getElementById('pageTitle');if(title&&p==='dashboard')title.textContent='今天';
    const eyebrow=system.querySelector('.topbar .eyebrow');if(eyebrow)eyebrow.textContent=work?'我的工程':'工程行政';
    const other=document.getElementById('nextMore');if(other?.querySelector('.nav-item.active'))other.open=true;
    if(false&&work&&p==='dashboard'&&window.YaoWorkspace?.ready()){
      if(!next.isConnected){next.dataset.built='';next.id='yaoNextDashboard';next.className='next-dashboard';app.prepend(next);}
      if(!next.dataset.built || dataDirty){next.dataset.built='1';dataDirty=false;layout();}
    }
    if((!work||p!=='dashboard')&&next.isConnected){next.remove();next.dataset.built='';}
  }

  function schedule(){if(renderPending)return;renderPending=true;requestAnimationFrame(()=>{renderPending=false;sync();restoreScroll();savedScroll=null});}
  renderNavigation();setupMobileNavigation();syncTheme();sync();
  try{const want=new URLSearchParams(location.search).get('page');if(want){const go=()=>{const b=nav.querySelector(`.nav-item[data-page="${CSS.escape(want)}"]`);if(b&&isLogged()&&window.YaoWorkspace?.ready()){b.click();history.replaceState(null,'',location.pathname);return true}};if(!go()){const t=setInterval(()=>{if(go())clearInterval(t)},300);setTimeout(()=>clearInterval(t),15000)}}}catch{}
  // 打勾完成等動作會讓整頁重畫：重畫前記住捲動位置，畫完馬上放回首頁內容並回到原位，不再跳回頂部。
  let savedScroll=null;
  const scrollers=()=>[document.scrollingElement,document.querySelector('#system .main'),app].filter(Boolean);
  function rememberScroll(){if(!savedScroll)savedScroll={page:page(),list:scrollers().map(el=>[el,el.scrollTop])}}
  function restoreScroll(){if(!savedScroll||savedScroll.page!==page())return;for(const [el,top] of savedScroll.list)if(el.scrollTop!==top)el.scrollTop=top}
  window.addEventListener('yao:before-render',rememberScroll);
  window.addEventListener('yao:rendered',()=>{
    /* 新首頁不再疊加舊 field home */
    restoreScroll();
  });
  window.addEventListener('yao:before-render',()=>{
    const input=document.getElementById('nextSmartInput');
    restoreInputFocus=Boolean(input&&document.activeElement===input);
    restoreCursor=input?.selectionStart ?? null;
  });
  window.addEventListener('yao:rendered',()=>{dataDirty=true;schedule()});
  // 行政頁的「回現場」按鈕
  document.addEventListener('click',e=>{if(e.target.closest?.('[data-go-field]')){e.preventDefault();openPage('dashboard');window.scrollTo(0,0)}});
  window.addEventListener('yao:admin-changed',()=>{dataDirty=true;schedule()});
  window.addEventListener('yao:item-saved',()=>{draft='';dataDirty=true;schedule()});
  new MutationObserver(schedule).observe(app,{childList:true});
  new MutationObserver(schedule).observe(nav,{subtree:true,attributes:true,attributeFilter:['class']});
  new MutationObserver(schedule).observe(system,{attributes:true,attributeFilter:['class']});
  document.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&isField()){
      e.preventDefault();window.openInboxModal?.();
    }
  });
  document.addEventListener('pointerdown',e=>{
    if(reduceMotion.matches||!isField())return;
    const btn=e.target.closest('.next-dashboard button,.next-main-links button');if(!btn)return;
    btn.classList.add('next-pressed');setTimeout(()=>btn.classList.remove('next-pressed'),180);
  },{passive:true});
  window.addEventListener('resize',()=>{if(innerWidth<820)document.body.classList.remove('next-compact')},{passive:true});
  function syncKeyboard(){document.body.classList.toggle('field-keyboard-open',Boolean(isField()&&window.visualViewport&&innerHeight-window.visualViewport.height>140&&document.activeElement?.matches('input,textarea,select')))}
  window.visualViewport?.addEventListener('resize',syncKeyboard);
  document.addEventListener('focusin',syncKeyboard);
  document.addEventListener('focusout',()=>requestAnimationFrame(syncKeyboard));
})();

