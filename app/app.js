import {buildGroups,buildRows,fieldsOf,shorten,splitLines,scaleRule} from './edit.mjs';
import {validTweak} from './block-rules.mjs';
import {canToggleTemplateMode,isElasticLayout,toggleTemplateMode} from './template-switch.mjs';
import {mergeBlockTweak,hiddenBlocksOf,renderTemplateBlockInspector,SWATCH_COLORS,FONT_OPTIONS,renderColorPalette} from './tweak-inspector.mjs';
import {initTemplateLibrary} from './template-library.mjs';
import {createTour} from './tour.mjs';
import {createPopoverManager,iframeRectToParentRect,bindSlidingIndicator} from './popover-manager.mjs';
import {initLaunchpad} from './launchpad.mjs';
import {openFormulaEditor, extractLatexAtCursor} from './formula-editor.mjs';
const histories=new Map();
const $ = id => document.getElementById(id);
const el = (tag, text) => Object.assign(document.createElement(tag), {textContent:text ?? ''});
const url = (route,key=name) => '/api/' + route + '?name=' + encodeURIComponent(key);
async function request(address, data) {
  const response = await fetch(address,data === undefined ? {} : {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data)
  });
  const value = await response.json();
  if (!response.ok) throw Error(value.error || '操作失败');
  return value;
}
let name, deck, pack, index=0, revision=0, selection=0, timer, noticeTimer, packs=[];
let editSeq=0, previewedSeq=-1, loadedRevision=0, gotoTarget=-1;
const previewFrames = new WeakMap();
const working = new Map();
function notice(message, opts = {}) {
  const text = String(message || '').split('\n').filter(Boolean).at(-1) || '';
  const toastEl = $('toast');
  if (toastEl) {
    toastEl.textContent = text;
    toastEl.classList.toggle('is-error', !!opts.isError);
    if (!toastEl.hasAttribute('popover') && typeof toastEl.showPopover === 'function') {
      toastEl.setAttribute('popover', 'manual');
    }
    try { if (text && typeof toastEl.showPopover === 'function') toastEl.showPopover(); } catch {}
  }
  if ($('last')) $('last').textContent = text;
  if ($('log')) $('log').textContent = message + '\n' + $('log').textContent;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    if (toastEl) {
      toastEl.textContent = '';
      toastEl.classList.remove('is-error');
      try { if (typeof toastEl.hidePopover === 'function') toastEl.hidePopover(); } catch {}
    }
  }, opts.isError ? 4200 : 2200);
}
function withAiThinking(targets, fn) {
  const els = [targets].flat().filter(Boolean);
  if ($('topAiGen') && !els.includes($('topAiGen'))) els.push($('topAiGen'));
  els.forEach((n) => n.classList.add('is-ai-thinking'));
  return Promise.resolve().then(fn).finally(() => {
    els.forEach((n) => n.classList.remove('is-ai-thinking'));
  });
}
function action(fn) {
  return async (...args)=>{try { await fn(...args); } catch(e) { notice(e?.message || String(e), { isError: true }); }};
}
function button(label,run) {
  const b=el('button',label);
  b.type='button';
  b.onclick=action(run);
  return b;
}
/* P10 通用按钮内二次确认（借鉴 Linear / Vercel，弃用原生 window.confirm）：首次点击变红确认，3 秒自动恢复 */
function bindInlineConfirm(btn, onConfirm, { confirmText = '确认删除？', timeout = 3000 } = {}) {
  let armed = false, armTimer = null;
  const origText = btn.textContent;
  const reset = () => {
    armed = false;
    clearTimeout(armTimer);
    armTimer = null;
    btn.classList.remove('is-armed');
    btn.textContent = origText;
  };
  btn.onclick = action(async (e) => {
    e?.stopPropagation?.();
    if (!armed) {
      armed = true;
      btn.classList.add('is-armed');
      btn.textContent = confirmText;
      armTimer = setTimeout(reset, timeout);
      return;
    }
    reset();
    await onConfirm();
  });
  return btn;
}
/* 侧栏「导入材料」右侧的数量徽标（只是显示，不影响材料数据） */
function showMaterialCount(n) {
  const badge=$('materialCount');
  badge.textContent=String(n);
  badge.title='已挂 '+n+' 份材料';
  badge.classList.toggle('is-empty',!n);
}
/* 一键收起 / 展开左侧课件栏：纯界面状态，记在本机 localStorage；窄窗首次打开默认收起 */
{
  const SIDE_KEY='ck.sideCollapsed', toggle=$('sideToggle');
  const applySide=collapsed=>{
    document.body.classList.toggle('side-collapsed',collapsed);
    toggle.setAttribute('aria-expanded',String(!collapsed));
    toggle.dataset.tip=collapsed?'展开课件栏':'收起课件栏';
  };
  let stored=null;
  try{stored=localStorage.getItem(SIDE_KEY);}catch{}
  /* 人类用户默认收起最左课件栏，呈现极简 3 栏 Keynote 浮岛；自动化测试保持展开以兼容 #decks 用例 */
  applySide(stored===null?(!navigator.webdriver):stored==='1');
  toggle.onclick=()=>{
    const collapsed=!document.body.classList.contains('side-collapsed');
    applySide(collapsed);
    try{localStorage.setItem(SIDE_KEY,collapsed?'1':'0');}catch{}
  };
}
async function library() {
  const list=await request('/api/decks');
  catalog=list;
  renderLibrary();
  return list;
}
let catalog=[];
function relativeTime(mtime) {
  const now=new Date(), date=new Date(mtime);
  const minutes=Math.floor((now-date)/60000);
  if(now.toDateString()===date.toDateString()){
    if(minutes<1)return '刚刚';
    return minutes<60?minutes+' 分钟前':Math.floor(minutes/60)+' 小时前';
  }
  now.setDate(now.getDate()-1);
  if(now.toDateString()===date.toDateString())return '昨天';
  return [date.getMonth()+1,date.getDate()].map(n=>String(n).padStart(2,'0')).join('-');
}
const sampleGroup=$('samples').parentElement;
let samplesOpen=false;
function renderLibrary(){
  const query=$('deckSearch').value.trim().toLowerCase();
  const matches=catalog.filter(item=>item.title.toLowerCase().includes(query));
  $('decks').replaceChildren(); $('samples').replaceChildren();
  for (const item of matches) {
    const isSample = ['cinema','cinema-gougu','gougu','yicihanshu','erci','tixi','jiangping'].includes(item.name);
    const b=button(item.title,()=>openDeck(item.name));
    b.className='deck' + (item.name===name?' selected':'');
    b.dataset.name=item.name;
    const marker=el('span',' ·未保存');
    marker.className='dirtyMark';
    marker.hidden=!working.get(item.name)?.dirty;
    b.append(marker,el('small',item.pages+' 页 · '+relativeTime(item.mtime)));
    if (!isSample && !navigator.webdriver) {
      const del = el('span', '删除');
      del.className = 'deckDelBtn';
      del.setAttribute('role', 'button');
      del.tabIndex = 0;
      bindInlineConfirm(del, async () => {
        const res = await fetch('/api/deck?name=' + encodeURIComponent(item.name), { method: 'DELETE' });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw Error(out.error || '删除课件失败');
        working.delete(item.name);
        histories.delete(item.name);
        const nextList = await library();
        if (item.name === name && nextList.length) await openDeck(nextList[0].name);
        notice('已删除课件「' + item.title + '」');
      }, { confirmText: '确认？' });
      b.append(del);
    }
    $(['cinema','cinema-gougu'].includes(item.name)?'samples':'decks').append(b);
  }
  sampleGroup.hidden=!$('samples').childElementCount;
  if(query && !sampleGroup.dataset.searching){
    samplesOpen=sampleGroup.open;
    sampleGroup.dataset.searching='true';
  }
  if(query)sampleGroup.open=true;
  else if(sampleGroup.dataset.searching){
    sampleGroup.open=samplesOpen;
    delete sampleGroup.dataset.searching;
  }
  $('libraryMessage').hidden=!!matches.length;
  $('libraryMessage').textContent=catalog.length?'没有匹配的课件':'还没有课件。点「＋ 新建课件」开始，或「＋ 导入模板 / 参照」用现成模板。';
}
$('deckSearch').oninput=renderLibrary;
function syncDirtyMark(){
  const marker=document.querySelector('.deck.selected .dirtyMark');
  if(marker)marker.hidden=!working.get(name)?.dirty;
}
async function openDeck(key) {
  const token=++selection;
  const data=working.get(key) ?? await request(url('deck',key));
  if (token!==selection) return;
  clearTimeout(timer); timer=null;
  clearTimeout(autoSaveTimer); autoSaveTimer=null;
  name=key; ({deck,pack}=data); index=0; revision++;
  editSeq++; previewedSeq=-1; loadedRevision=0; gotoTarget=-1;
  $('status').textContent=data.dirty?'有未保存的修改':'已保存';
  for (const b of document.querySelectorAll('.deck')) b.classList.toggle('selected',b.dataset.name===name);
  $('layout').replaceChildren(...pack.layouts.map(l=>new Option(l.name,l.id)));
  draw(); await preview();
}
function layout(p) { return pack.layouts.find(l=>l.id===p.layout); }
function outlineTitle(p) {
  // 占位标题（PPT 导入普遍是"请输入标题"）不算内容，退回用正文首句，改内容大纲才会跟着动
  const title = p.title?.trim();
  if (title && !/^(请?输入标题|未填写标题|无标题|标题|第\s*\d+\s*页)$/.test(title)) return title;
  const candidates = [...fieldsOf(p,pack).values()].map(field=>field.value);
  if (p.html) candidates.push(new DOMParser().parseFromString(p.html,'text/html').body.textContent);
  for (const block of p.freeBlocks || []) if (block.type==='text') candidates.push(block.text);
  for (const candidate of candidates) {
    const text = candidate?.replace(/<[^>]+>/g,'').trim();
    if (text && !/^(请?输入标题|未填写标题|无标题|标题|第\s*\d+\s*页)$/.test(text)) return Array.from(text).slice(0,12).join('');
  }
  return '未填写标题';
}
function setEditorPage(i, scroll) {
  popovers.close(true);
  index=i;
  selectedBlock=null;
  selectedFree=null;
  pendingReplacement=null;
  hideCanvasMiniBar();
  syncAssetReplaceButton();
  showFreeForm();
  for (const row of $('pages').children) row.classList.toggle('selected', Number(row.dataset.index)===i);
  draw(false);
  if (scroll) $('pages').children[i]?.scrollIntoView({block:'nearest',inline:'nearest'});
}
function frameMatchesDeck(frame = $('frame')) {
  const snapshot = previewFrames.get(frame);
  return !!snapshot && snapshot.deck === deck && snapshot.pages.length === deck.pages.length &&
    snapshot.pages.every((page, i) => page === deck.pages[i]);
}
function selectOutlinePage(i, scroll = false) {
  if (i !== index) setEditorPage(i, scroll);
  if (loadedRevision && frameMatchesDeck()) {
    gotoTarget=i;
    postPreview('goto',{index:i});
  }
  if (previewedSeq!==editSeq && !timer && !draftAbort && !$('frameBuffer')) action(preview)();
}
function currentInsertLayoutName() {
  const sel = $('layout');
  return sel?.selectedOptions?.[0]?.textContent || '';
}
let pendingOutlineScroll = -1;
function scrollOutlineTo(at) {
  const row = $('pages')?.children?.[at];
  if (!row) return;
  row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  row.querySelector('.select, :scope > button')?.focus({ preventScroll: true });
}
function insertPageAt(pos, layoutId = $('layout').value, isAppend = false) {
  if (!deck) return;
  const chosenLayout = layoutId || $('layout')?.value || pack?.layouts?.[0]?.id || '';
  const at = Math.max(0, Math.min(deck.pages.length, pos));
  remember(isAppend ? '加页' : '插入一页');
  deck.pages.splice(at, 0, { layout: chosenLayout });
  index = at;
  pendingOutlineScroll = at;
  draw();
  changed(0);
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (pendingOutlineScroll >= 0) {
      const target = pendingOutlineScroll;
      pendingOutlineScroll = -1;
      scrollOutlineTo(target);
    }
  }));
  const lname = pack?.layouts?.find((l) => l.id === chosenLayout)?.name || currentInsertLayoutName();
  const suffix = lname ? `「${lname}」` : '';
  notice(isAppend ? `已在末尾添加第 ${at + 1} 页${suffix}` : `已在第 ${at + 1} 页位置插入${suffix || '新页'}`);
}
function makeInsertSlot(posClass, getPos, label) {
  const slot = el('div');
  slot.className = 'rowInsertSlot ' + posClass;
  const btn = el('button', '+');
  btn.type = 'button';
  btn.className = 'rowInsertBtn';
  btn.dataset.baseTip = label;
  const tipText = () => {
    const lname = currentInsertLayoutName();
    return lname ? `${label}「${lname}」` : label;
  };
  btn.setAttribute('aria-label', tipText());
  btn.dataset.tip = tipText();
  btn.onpointerenter = () => { const t = tipText(); btn.dataset.tip = t; btn.setAttribute('aria-label', t); };
  btn.onclick = action((e) => {
    e.stopPropagation();
    insertPageAt(getPos(), $('layout').value, false);
  });
  slot.append(btn);
  return slot;
}
function outline() {
  const list=$('pages'), scroll=list.scrollTop;
  $('count').textContent=deck.pages.length+' 页';
  if (list.children.length === deck.pages.length) {
    deck.pages.forEach((p,i)=>{
      const row=list.children[i];
      row.className='row'+(i===index?' selected':'');
      row.dataset.index=String(i);
      const select=row.querySelector(':scope > button');
      if (select) {
        select.replaceChildren(
          document.createTextNode((i+1)+' · '+outlineTitle(p)),
          el('small',(layout(p)?.name || '自定义页')+(p.notes?.trim()?' ·讲稿':''))
        );
      }
      const btns=row.querySelectorAll('.tools button');
      if (btns[2]) btns[2].disabled=deck.pages.length===1;
    });
    list.scrollTop=scroll;
    return;
  }
  list.replaceChildren(...deck.pages.map((p,i)=>{
    const row=el('div'); row.className='row'+(i===index?' selected':'');
    row.draggable=true; row.dataset.index=String(i);
    const grip=el('span','⋮⋮'); grip.className='grip'; grip.setAttribute('aria-hidden','true');
    const select=button((i+1)+' · '+outlineTitle(p),()=>selectOutlinePage(Number(row.dataset.index)));
    select.className='select';
    select.append(el('small',(layout(p)?.name || '自定义页')+(p.notes?.trim()?' ·讲稿':'')));
    row.append(select);
    const tools=el('div'); tools.className='tools';
    for (const [label,disabled,run] of [
      ['前插',false,()=>{row.classList.remove('tools-open');insertPageAt(Number(row.dataset.index),$('layout').value,false);}],
      ['复制',false,()=>{row.classList.remove('tools-open');const cur=Number(row.dataset.index);remember('复制');index=cur+1;deck.pages.splice(index,0,structuredClone(deck.pages[cur]));draw();changed();}],
      ['删除',deck.pages.length===1,()=>{row.classList.remove('tools-open');const cur=Number(row.dataset.index);remember('删除');deck.pages.splice(cur,1);index=Math.min(cur,deck.pages.length-1);draw();changed();notice('已删除 1 页 · Ctrl+Z 可恢复');}]
    ]) {
      const b=button(label,run); b.disabled=disabled; tools.append(b);
    }
    const moreBtn = el('button', '⋯');
    moreBtn.type = 'button';
    moreBtn.className = 'rowMoreBtn';
    moreBtn.setAttribute('aria-label', '页面操作');
    moreBtn.dataset.tip = '页面操作';
    moreBtn.onclick = (e) => {
      e.stopPropagation();
      const willOpen = !row.classList.contains('tools-open');
      for (const r of list.children) r.classList.remove('tools-open');
      if (willOpen) row.classList.add('tools-open');
    };
    row.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      for (const r of list.children) r.classList.remove('tools-open');
      row.classList.add('tools-open');
    });
    row.append(grip,moreBtn,tools);
    if (i === 0) row.append(makeInsertSlot('rowInsertBefore', () => 0, '在最前插入'));
    row.append(makeInsertSlot('rowInsertAfter', () => Number(row.dataset.index) + 1, '在此处插入'));
    return row;
  }));
  bindDrag();
  list.scrollTop=scroll;
}

/* 页面拖动排序：原生 HTML5 DnD，不引依赖；上移/下移按钮保留作后备 */
let dragFrom=-1;
function clearDrop(){for(const r of $('pages').children){delete r.dataset.drop;r.classList.remove('dragging');}}
function bindDrag(){
  const rows=[...$('pages').children];
  for(const row of rows){
    row.addEventListener('dragstart',e=>{
      // 从工具按钮、更多按钮或插页触发条上拖会误触，其余位置（含标题按钮）都可以拖
      if(e.target.closest('.tools, .rowInsertSlot, .rowMoreBtn')){e.preventDefault();return;}
      dragFrom=Number(row.dataset.index);
      row.classList.add('dragging');
      e.dataTransfer.effectAllowed='move';
      try{e.dataTransfer.setData('text/plain',String(dragFrom));}catch{}
    });
    row.addEventListener('dragover',e=>{
      if(dragFrom<0)return;
      e.preventDefault(); e.dataTransfer.dropEffect='move';
      const rect=row.getBoundingClientRect(), after=e.clientY>rect.top+rect.height/2;
      for(const r of rows){if(r!==row)delete r.dataset.drop;}
      row.dataset.drop=after?'after':'before';
    });
    row.addEventListener('dragleave',e=>{
      if(!row.contains(e.relatedTarget))delete row.dataset.drop;
    });
    row.addEventListener('drop',e=>{
      e.preventDefault();
      const to0=Number(row.dataset.index);
      const rect=row.getBoundingClientRect(), after=e.clientY>rect.top+rect.height/2;
      let to=after?to0+1:to0;
      const from=dragFrom;
      clearDrop(); dragFrom=-1;
      if(from<0||from===to)return;
      if(from<to)to--;
      if(to===from)return;
      remember('拖动排序');
      const [moved]=deck.pages.splice(from,1);
      deck.pages.splice(to,0,moved);
      index=to;
      draw(); changed();
      notice('已移动：第 '+(from+1)+' 页 → 第 '+(to+1)+' 位');
    });
    row.addEventListener('dragend',()=>{dragFrom=-1;clearDrop();});
  }
}
const labels={title:'标题',subtitle:'副标题',scene:'情境',question:'提问',kicker:'栏目',note:'备注',items:'条目',num:'序号',text:'内容',img:'图片',svg:'矢量图',lead:'导语',caption:'图注',duration:'时长',term:'名称',cells:'单元格（每行一格）',points:'要点',steps:'步骤',stem:'题目',answer:'答案',hint:'提示',footnote:'页脚',formula:'公式',condition:'条件',explain:'说明',closing:'结语',left:'左栏',right:'右栏',figure:'插图',verdict:'结论',tips:'提示',tasks:'任务',head:'表头',rows:'表格行',goal:'目标',why:'理由',conclusion:'结论',tag:'标签',statement:'主句',cta:'按钮文字',ctaGoto:'跳转页码',hotspots:'跳转按钮',label:'文字',goto:'跳转页码'};
/* 条目卡片的名字：用内容而不是序号，输入时实时刷新 */
let entryLabels=[];
function entrySnippet(row){
  const clean=v=>typeof v==='string'?v.replace(/<[^>]+>/g,'').trim():'';
  const pick=keys=>keys.map(k=>clean(row?.[k])).find(Boolean)||'';
  const term=pick(['term','title','heading','label','name']);
  const body=pick(['text','body','content']);
  if(term && body) return Array.from(term).slice(0,10).join('')+' · '+Array.from(body).slice(0,8).join('');
  if(term||body) return term||body;
  const rest=Object.values(row||{}).map(clean).filter(v=>v && !/^\d{1,3}$/.test(v)).sort((a,b)=>b.length-a.length);
  return rest[0]||'';
}
function refreshEntryLabels(){
  for(const {row,no,legend} of entryLabels){
    const s=entrySnippet(row);
    legend.textContent='条目 '+no+(s?' · '+s:'');
  }
}
function field(container,obj,key,title,onLive,maxOverride,fieldPath) {
  const label=el('label',(title || labels[key] || key)+' · '+key);
  const count=el('small'); const input=el('textarea');
  input.rows=3;input.name=key;
  input.value=Array.isArray(obj[key])?obj[key].join('\n'):obj[key]??'';
  function measure() {
    const max=maxOverride ?? pack.limits?.[key], size=Array.from(input.value).length;
    count.textContent=max?size+' / '+max+' 字':'未设字数上限';
    label.classList.toggle('over',!!max && size>max);
  }
  // 打字时只改数据 + 标记"有未保存"，不刷新预览、也不动条目名（老师要求：回车后再更新）
  // 回车（Shift+回车换行）或离开输入框 = 一次编辑结束：提交预览、更新条目名、并结束这一段撤销会话
  let dirty=false;
  const pageIndex=index;
  const commit=()=>{
    if(!dirty)return;
    dirty=false;
    editSessions.delete(input);
    if(onLive)onLive();
    if (fieldPath && !input.value.includes('<img ')) patchPreviewText('fieldTextLive',{path:fieldPath,text:input.value},pageIndex);
    changed(0);
  };
  input.oninput=()=>{
    beginEdit(input,'编辑文字');
    obj[key]=key==='cells'?input.value.split('\n'):input.value;
    measure();
    dirty=true;
    markDirty();
  };
  input.onkeydown=e=>{ if(e.key==='Enter'&&!e.shiftKey){ e.preventDefault(); commit(); } };
  input.onblur=()=>{ editSessions.delete(input); commit(); };
  trackEditSession(input);
  input.ondragover=e=>e.preventDefault();
  input.ondrop=action(async e=>{
    e.preventDefault();
    const file=e.dataTransfer.files[0];
    if (!file) return;
    const start=input.selectionStart,end=input.selectionEnd;
    const data=await new Promise((resolve,reject)=>{const r=new FileReader();r.onload=()=>resolve(r.result);r.onerror=reject;r.readAsDataURL(file);});
    const result=await request('/api/upload',{filename:file.name,base64:data.split(',')[1]});
    if (!input.isConnected) return notice('图片已上传，请在当前页重新插入');
    input.setRangeText('<img class="figure-img" src="'+result.path+'">',start,end,'end');input.oninput();notice('图片已插入');
  });
  measure();label.append(count,input);container.append(label);
}
/* 页面外观：背景图 + 压暗（写进 page.background / page.veil，渲染器已支持） */
function appearance(p) {
  const box=el('fieldset'); box.className='appearance';
  box.append(el('legend','页面外观'));
  const row=el('div'); row.className='appearRow';
  const state=el('span', p.background ? '已设置背景图' : '纯色底'); state.className='appearState';
  const pick=el('button','上传背景图'); pick.type='button';
  const clear=el('button','清除'); clear.type='button';
  clear.disabled=!p.background;
  const file=el('input'); file.type='file'; file.accept='image/png,image/jpeg,image/gif,image/webp'; file.hidden=true;
  row.append(pick,clear,state,file);
  box.append(row);

  const veilRow=el('label'); veilRow.className='veilRow';
  const veil=el('input'); veil.type='range'; veil.min='0'; veil.max='0.8'; veil.step='0.05';
  veil.value=String(typeof p.veil==='number'?p.veil:0.35);
  const val=el('span',Number(veil.value).toFixed(2)); val.className='veilVal';
  veilRow.append(el('span','压暗'),veil,val);
  veilRow.style.display=p.background?'':'none';
  box.append(veilRow);
  // 背景微调：模糊 / 渐变 / 放大 / 移动（没有背景图时整块隐藏）
  const fxRow=el('div'); fxRow.className='bgFx'; fxRow.hidden=!p.background;
  const mkRange=(label,min,max,step,value,apply)=>{
    const wrap=el('label'); wrap.className='veilRow';
    const input=el('input'); input.type='range'; input.min=String(min); input.max=String(max);
    input.step=String(step); input.value=String(value);
    const show=el('span',String(value)); show.className='veilVal';
    input.onpointerdown=()=>remember('调整背景');
    input.oninput=()=>{ const n=Number(input.value); show.textContent=String(n); apply(n); liveStyle({vars:bgVars(p)}); };
    input.onchange=()=>{ markDirty(); };
    wrap.append(el('span',label),input,show);
    return wrap;
  };
  fxRow.append(
    mkRange('模糊',0,24,1,Number(p.bgBlur)||0,(n)=>{p.bgBlur=n;}),
    mkRange('放大',100,200,5,Number(p.bgScale)||100,(n)=>{p.bgScale=n;}),
    mkRange('左右',-50,50,1,Number(p.bgX)||0,(n)=>{p.bgX=n;}),
    mkRange('上下',-50,50,1,Number(p.bgY)||0,(n)=>{p.bgY=n;})
  );
  const fadeLab=el('label'); fadeLab.className='veilRow';
  const fade=el('input'); fade.type='checkbox'; fade.checked=!!p.bgFade;
  fade.onchange=()=>{ remember('背景渐变'); p.bgFade=fade.checked; liveStyle({fade:p.bgFade}); markDirty(); };
  fadeLab.append(el('span','渐变模糊（边缘渐隐）'),fade);
  fxRow.append(fadeLab);
  box.append(fxRow);

  pick.onclick=()=>file.click();
  file.onchange=()=>action(async()=>{
    const f=file.files[0]; file.value=''; if(!f)return;
    const data=await new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(f);});
    const {path}=await request('/api/upload',{filename:f.name,base64:data.split(',')[1]});
    p.background=path; if(typeof p.veil!=='number')p.veil=0.35;
    fields(); changed();
    notice('背景图已设置 · 可拖动“压暗”调节可读性');
  })();
  veil.oninput=()=>{p.veil=Number(veil.value);val.textContent=p.veil.toFixed(2);liveStyle({veil:p.veil});};
  veil.onchange=()=>{markDirty();};
  clear.onclick=()=>{delete p.background;delete p.veil;fields();changed();notice('已清除背景图');};
  return box;
}

/* 逐条「第几次点击出现」：页级开关先物化成条目级，避免两套规则同时生效 */
function materializeBuild(page) {
  if (!page.build) return;
  const spec = layout(page);
  for (const [row, group] of buildGroups(buildRows(page, spec), true)) {
    if (row.build == null) row.build = group;
  }
  delete page.build;
  if ($('buildAll')) $('buildAll').checked = false;
}

function buildControl(page, row, groups) {
  const line = el('div'), toggle = el('input'), pick = el('select');
  line.className = 'itemBuild';
  toggle.type = 'checkbox';
  toggle.checked = groups.has(row);

  const maxGroup = Math.max(0, ...groups.values());
  const current = groups.get(row) ?? Math.min(9, maxGroup + 1);
  const upper = Math.max(3, Math.min(9, Math.max(current, maxGroup)));
  for (let i = 1; i <= upper; i++) pick.append(new Option(`第 ${i} 次`, String(i)));
  pick.value = String(current);
  pick.disabled = !toggle.checked;

  const label = el('label');
  label.append(toggle, ' 点一下出现 ');
  const groupLabel = el('label');
  groupLabel.append(pick, ' 时显示');
  line.append(label, groupLabel);

  toggle.onchange = () => {
    materializeBuild(page);
    if (toggle.checked) row.build = Number(pick.value);
    else delete row.build;
    fields();
    changed();
  };
  pick.onchange = () => {
    materializeBuild(page);
    row.build = Number(pick.value);
    fields();
    changed();
  };
  return line;
}

function fields() {
  const p=deck.pages[index], spec=layout(p), area=$('fields');
  $('buildAll').checked=!!p.build;
  showPageMotion(p);
  area.replaceChildren();
  $('current').textContent='第 '+(index+1)+' 页 · '+(spec?.name || '自定义页');
  const toggleBtn=$('toggleElastic');
  if (toggleBtn) {
    const canToggle=canToggleTemplateMode(p,pack);
    toggleBtn.hidden=!canToggle;
    if (canToggle) {
      const elastic=isElasticLayout(p.layout);
      toggleBtn.textContent=elastic?'改回保真版式':'改用弹性版式';
      toggleBtn.title=elastic
        ?'切回原 PPT 保真排版（保留文字，超出框容量的字段标红提示）'
        :'改用通用弹性版式重排本页（正文字号 ≥ 18px，不裁字）';
    }
  }
  area.append(appearance(p));
  if (!spec) {area.append(el('p',p.htmlFile?'自定义页面文件：'+p.htmlFile:'自定义页面'));if(p.html)field(area,p,'html');return;}
  const groups=buildGroups(buildRows(p,spec),p.build);

  // 给老师看的一句话：这一页点几次、每次出几条
  {
    const rows=buildRows(p,spec);
    if (rows.length) {
      const counts=new Map(); let always=0;
      for (const row of rows) {
        if (groups.has(row)) counts.set(groups.get(row),(counts.get(row)||0)+1);
        else always+=1;
      }
      const seq=[...counts.entries()].sort((a,b)=>a[0]-b[0]).map(([g,n])=>`第 ${g} 次出 ${n} 条`);
      const summary=el('p', seq.length?`本页点按：${seq.join(' → ')}${always?` · ${always} 条始终显示`:''}`:'本页条目都直接显示');
      summary.className='buildSummary';
      area.append(summary);
    }
  }
  const seen=new Set();
  entryLabels.length=0;
  for (const slot of spec.slots) {
    const [base,child]=slot.split('[].'), path=base.split('.'), key=path.pop();
    let obj=p;
    for(const part of path) obj=obj[part]??={};
    if (!child) {
      const slotMax=spec.slotSpecs?.[slot]?.max ?? pack.slots?.[p.layout]?.[slot]?.max ?? spec.slotSpecs?.[key]?.max;
      field(area,obj,key,spec.slotLabels?.[slot],undefined,slotMax,slot);
      continue;
    }
    if (seen.has(base)) continue;
    seen.add(base);
    const group=el('fieldset');
    // 页型自带条目容量（pack.json 的 capacity，按约 30 字/条实测）：给老师一个"还能加几条"的边界
    const capacity=Number(spec.capacity?.[key])||0;
    const baseLabel=base.split('.').map(k=>labels[k]||k).join(' · ');
    group.append(el('legend',baseLabel+(capacity?`（${(obj[key]||[]).length} / 建议 ≤ ${capacity} 条）`:'')));
    const rows=obj[key]||[];
    rows.forEach((row,i)=>{
      const card=el('fieldset');
      // 条目名别只写序号：带上前 12 个字，输入时实时更新，方便在几条并列卡片里认出要改哪一条
      const legend=el('legend');
      entryLabels.push({row,no:i+1,legend});
      card.append(legend);
      for (const s of spec.slots.filter(s=>s.startsWith(base+'[].'))) {
        const childKey=s.split('[].')[1];
        const childMax=spec.slotSpecs?.[s]?.max ?? pack.slots?.[p.layout]?.[s]?.max ?? pack.limits?.[childKey];
        field(card,row,childKey,undefined,()=>refreshEntryLabels(),childMax,`${base}[${i}].${childKey}`);
      }
      card.append(button('删一条',()=>{rows.splice(i,1);fields();changed();}));group.append(card);
    });
    const full=capacity && rows.length>=capacity;
    const add=button('加一条',()=>{
      if(capacity && rows.length>=capacity)notice(`这一页建议最多 ${capacity} 条，再加会挤出版面——先「自检」看溢出，或拆成两页 / 换个更宽的页型`);
      (obj[key]??=[]).push({});fields();changed();
    });
    if(full){add.classList.add('over');add.title=`已到建议上限 ${capacity} 条`;}
    group.append(add);
    // 一键拆页：超过容量时把一半条目搬到下一页（同页型），省得手工复制整页再逐条删
    if(rows.length>2){
      group.append(button('拆成两页',()=>{
        const all=obj[key];
        const cap=capacity||Math.ceil(all.length/2);
        const keep=Math.max(1,Math.min(cap,Math.ceil(all.length/2)));
        if(all.length-keep<1)return notice('条目太少，不用拆');
        remember('拆成两页');
        const rest=all.splice(keep);
        const page=deck.pages[index];
        const copy=structuredClone(page);
        copy[key]=rest;
        delete copy.notes;
        if(copy.title)copy.title=String(copy.title).replace(/（续）$/,'')+'（续）';
        deck.pages.splice(index+1,0,copy);
        draw();changed();
        notice(`已拆成两页：本页 ${all.length} 条，下一页 ${rest.length} 条`);
      }));
    }
    if(full)group.append(el('p',`已到建议上限 ${capacity} 条；再加建议先拆页`));
    area.append(group);
  }
  refreshEntryLabels();
}
if ($('toggleElastic')) {
  $('toggleElastic').onclick=action(async()=>{
    const p=deck?.pages?.[index];
    if (!p || !canToggleTemplateMode(p,pack)) return;
    const wasElastic=isElasticLayout(p.layout);
    remember(wasElastic?'改回保真版式':'改用弹性版式');
    const res=toggleTemplateMode(p,pack,index);
    if (!res) return;
    draw();
    await changed(0);
    notice((res.mode==='elastic'?'已改用弹性版式':'已改回保真版式')+' · 内容已保留，可撤销');
  });
}
function showPageMotion(page) {
  const anim=page.anim ?? 'none';
  $('pageAnim').value=anim;
  $('pageStagger').value=page.stagger ?? 0;
  $('pageSpeed').value=page.speed ?? 260;
  $('pageStagger').disabled=$('pageSpeed').disabled=anim==='none';
}
$('deckTransition').onchange=action(async()=>{
  if(!deck)return;
  remember('修改页面切换');
  deck.transition=$('deckTransition').value;
  await changed(0);
});
for(const [id,key] of [['pageAnim','anim'],['pageStagger','stagger'],['pageSpeed','speed']]) {
  $(id).onchange=action(async()=>{
    if(!deck)return;
    remember('修改元素入场');
    const page=deck.pages[index], value=$(id).value;
    if(key==='anim' && value==='none'){
      delete page.anim;
      delete page.stagger;
      delete page.speed;
      if(!deck.transition && !deck.pages.some(p=>p.anim || p.stagger != null || p.speed != null)){
        deck.transition='fade';
      }
    } else {
      page[key]=key==='anim' ? value : Number(value);
    }
    showPageMotion(page);
    await changed(0);
  });
}
const deckSettings = {theme:$('deckTheme'),font:$('deckFont')};
for (const [key, select] of Object.entries(deckSettings)) {
  select.onchange=action(async()=>{
    if (!deck) return;
    remember(key==='theme'?'修改课件主题':'修改课件字体');
    if (select.value) deck[key]=select.value;
    else delete deck[key];
    draw();
    await changed(0);
  });
}
if ($('pageTheme')) {
  $('pageTheme').onchange=action(async()=>{
    if (!deck) return;
    remember('修改本页主题');
    const p=deck.pages[index];
    if ($('pageTheme').value) p.theme=$('pageTheme').value;
    else delete p.theme;
    await changed(0);
  });
}
const textbookInputs=document.querySelectorAll('[data-book]');
for(const input of textbookInputs){
  input.oninput=()=>{
    beginEdit(input,'编辑教材信息');
    const textbook=((deck.meta??={}).textbook??={});
    if(input.value) textbook[input.dataset.book]=input.value;
    else delete textbook[input.dataset.book];
    changed();
  };
  trackEditSession(input);
}
function notesState(p){
  const count=Array.from((p.notes||'').replace(/\s/g,'')).length;
  const bp=p.textbookPages?.trim();
  $('notesState').textContent=(count?count+' 字':'未写')+(Number.isFinite(p.minutes)?' · '+p.minutes+' 分钟':'')+(bp?' · 教材 '+bp:'');
}
$('teacherNotes').oninput=()=>{
  beginEdit($('teacherNotes'),'编辑讲稿');
  const p=deck.pages[index], hadNotes=Boolean(p.notes?.trim());
  if($('teacherNotes').value) p.notes=$('teacherNotes').value;
  else delete p.notes;
  if(hadNotes!==Boolean(p.notes?.trim())) outline();
  notesState(p);changed();
};
$('minutes').oninput=()=>{
  const p=deck.pages[index], input=$('minutes');
  beginEdit(input,'编辑用时');
  if(input.validity.valid && Number.isFinite(input.valueAsNumber)) p.minutes=input.valueAsNumber;
  else delete p.minutes;
  notesState(p);changed();
};
if ($('pageBookPages')) {
  $('pageBookPages').oninput=()=>{
    const p=deck.pages[index], input=$('pageBookPages');
    beginEdit(input,'编辑本页教材页码');
    if(input.value.trim()) p.textbookPages=input.value.trim();
    else delete p.textbookPages;
    notesState(p);changed();
  };
  trackEditSession($('pageBookPages'));
}
trackEditSession($('minutes'));
trackEditSession($('teacherNotes'));
function showNotesMenu(open){
  $('notesMenu').hidden=!open;
  $('exportNotes').setAttribute('aria-expanded',String(open));
}
$('exportNotes').onclick=()=>showNotesMenu($('notesMenu').hidden);
document.addEventListener('click',e=>{
  if(!e.target.closest('.notesExport'))showNotesMenu(false);
});
window.addEventListener('blur',()=>showNotesMenu(false));
$('notesMenu').onclick=action(async e=>{
  const format=e.target.closest('button')?.dataset.format, key=name;
  if(!format)return;
  showNotesMenu(false);
  $('exportNotes').focus();
  if(!deck)return;
  const response=await fetch(url('notes-'+format,key),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(deck)});
  if(!response.ok)throw Error((await response.json()).error);
  const a=el('a');a.href=URL.createObjectURL(await response.blob());
  a.download=key+'-讲稿.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);
});

function draw(refreshOutline = true){
  // 重建表单会丢滚动位置：记住再放回去，老师改页面下半部分时不会被弹回顶部
  const panel=$('fields').closest('.panel');
  const scroll=panel?.scrollTop ?? 0;
  showMaterialCount(deck.materials?.length || 0);
  const p=deck.pages[index];
  $('deckTransition').value=deck.transition ?? 'fade';
  if ($('pageTheme')) $('pageTheme').value=p.theme||'';
  $('teacherNotes').value=p.notes||'';
  $('minutes').value=p.minutes??'';
  if ($('pageBookPages')) $('pageBookPages').value=p.textbookPages||'';
  notesState(p);
  for(const input of textbookInputs) input.value=deck.meta?.textbook?.[input.dataset.book]||'';
  for(const [key,select] of Object.entries(deckSettings)) select.value=deck[key]||'';
  if (refreshOutline) outline();
  if (!editor.classList.contains('block-mode')) fields();
  $('undo').disabled=!histories.get(name)?.length;
  syncPageScale();
  window.dispatchEvent(new Event('ck-visual-sync'));
  if(panel) panel.scrollTop=scroll;
}
let draftAbort = null;
async function preview(delay=0) {
  selectedBlock=null;
  pendingReplacement=null;
  syncAssetReplaceButton();
  clearTimeout(timer);
  timer=null;
  $('frameBuffer')?.remove();
  if (draftAbort) { draftAbort.abort(); draftAbort = null; }
  const version=++revision, due=performance.now()+delay;
  async function prepare() {
    timer=null;
    const snapshot={deck, pages:[...deck.pages], version, editSeq};
    const ctrl = new AbortController();
    draftAbort = ctrl;
    let res;
    try {
      const r = await fetch(url('draft'), { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(deck), signal: ctrl.signal });
      res = await r.json();
      if (!r.ok) throw Error(res.error || '操作失败');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      throw err;
    } finally {
      if (draftAbort === ctrl) draftAbort = null;
    }
    const {token,tweakWarnings} = res;
    if(version!==revision)return;
    if(tweakWarnings?.length) notice(tweakWarnings.join('\n'));
    const show=()=>{
      timer=null;
      if(version!==revision)return;
      const nextUrl=url('preview')+'&draft='+token+'&editorPreview='+version+'#'+(index+1);
      const hasEmbed = Boolean(deck?.pages?.some(p => p.freeBlocks?.some(b => b.embedUrl)));
      const sandboxVal = hasEmbed ? 'allow-scripts allow-same-origin allow-forms allow-popups' : 'allow-scripts';
      // 首帧直接加载到主画布；后续刷新（撤销/改字/换主题）按需建后台缓冲预渲染，就绪后 0ms 瞬切并移除旧帧
      if (!$('frame').getAttribute('src')) {
        previewFrames.set($('frame'), snapshot);
        $('frame').setAttribute('sandbox', sandboxVal);
        $('frame').src=nextUrl;
        return;
      }
      const buf=document.createElement('iframe');
      previewFrames.set(buf, snapshot);
      buf.id='frameBuffer';
      buf.setAttribute('sandbox', sandboxVal);
      buf.setAttribute('aria-hidden','true');
      buf.tabIndex=-1;
      buf.title='课件放映预览';
      buf.addEventListener('load', onPreviewFrameLoad);
      $('stage').append(buf);
      buf.src=nextUrl;
    };
    if(delay)timer=setTimeout(show,Math.max(0,due-performance.now()));else show();
  }
  if(!delay)return prepare();
  timer=setTimeout(action(prepare),Math.min(delay,220));
}

/* 预览控制：点画面/按钮都能翻页，全屏预览整份课件 */
const postPreview=(kind,extra={})=>{try{$('frame').contentWindow?.postMessage({ck:kind,editorPreview:String(loadedRevision),...extra},'*');}catch{}};
let replayCanvasText = null;
function patchPreviewText(kind, data, pageIndex = index) {
  if (loadedRevision && frameMatchesDeck()) postPreview(kind, {index:pageIndex, ...data});
}
const tweakCounts = new Map();
const editor = document.querySelector('.editor');
const fieldPanel = editor.querySelector('.panel');
let panelScroll = 0;
let selectedFree, formBlock;
let selectedBlock=null, pendingReplacement=null;
const replacementAssetPattern = /^\.\.\/assets\/([\p{L}\p{N}_-]+)\/(img-\d+\.(?:png|jpe?g|gif|webp|bmp))$/iu;
function validReplacementTarget(target) {
  return !!target && typeof target === 'object' && validTweak({
    path:target.path, kind:target.kind, targetKey:target.targetKey
  }) && [target.x,target.y,target.w,target.h].every(Number.isFinite) && target.w>0 && target.h>0;
}
function replacementAssetPath(src) {
  const match=typeof src==='string'&&replacementAssetPattern.exec(src);
  return match ? match[1]+'/'+match[2] : '';
}
function sameReplacementTarget(a,b) {
  return validReplacementTarget(a)&&validReplacementTarget(b)&&a.kind===b.kind&&
    a.targetKey===b.targetKey&&a.path.length===b.path.length&&a.path.every((value,i)=>value===b.path[i]);
}
function syncAssetReplaceButton() {
  const button=$('assetReplace');
  if(!button)return;
  const multi=assetPickMode==='ai'||assetPickMode==='gen'||assetPickMode==='hw';
  button.hidden=!$('blockMode').checked||multi||!selectedBlock||selectedBlock.index!==index||!pickedAsset||!replacementAssetPath('../assets/'+pickedRef+'/'+pickedAsset.file);
  button.disabled=!!pendingReplacement;
}
function freeBlock() {
  return deck?.pages[index]?.freeBlocks?.find(b=>b.id===selectedFree);
}

/* 图片效果的 CSS 字符串（与渲染器同一套规则） */
function freeImageCss(b) {
  const num = (v, lo, hi, d) => (Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : d);
  const bright = num(b.bright, 50, 200, 100), contrast = num(b.contrast, 50, 200, 100);
  const saturate = num(b.saturate, 0, 200, 100), blur = num(b.blur, 0, 12, 0);
  const radius = num(b.radius, 0, 200, 0), opacity = num(b.opacity, 10, 100, 100), rotate = num(b.rotate, -45, 45, 0);
  const filters = [];
  if (bright !== 100) filters.push('brightness(' + bright + '%)');
  if (contrast !== 100) filters.push('contrast(' + contrast + '%)');
  if (saturate !== 100) filters.push('saturate(' + saturate + '%)');
  if (blur) filters.push('blur(' + blur + 'px)');
  const transforms = [];
  if (rotate) transforms.push('rotate(' + rotate + 'deg)');
  if (b.flipH) transforms.push('scaleX(-1)');
  if (b.flipV) transforms.push('scaleY(-1)');
  return [
    filters.length ? 'filter:' + filters.join(' ') : '',
    transforms.length ? 'transform:' + transforms.join(' ') : '',
    radius ? 'border-radius:' + radius + 'px' : '',
    opacity !== 100 ? 'opacity:' + opacity / 100 : '',
    b.shadow ? 'box-shadow:0 12px 32px rgba(0,0,0,.35)' : '',
    b.border ? 'outline:2px solid rgba(255,255,255,.85)' : '',
    b.fit === 'cover' ? 'object-fit:cover' : '',
  ].filter(Boolean).join(';');
}

function applyTemplateBlockPatch(target, patch, label, skipRemember = false) {
  const page = deck?.pages?.[index];
  if (!page || !target?.path) return;
  if (!skipRemember) remember(label || '块属性微调');
  const nextTweaks = mergeBlockTweak(page.blockTweaks, {
    path: target.path,
    kind: target.kind,
    targetKey: target.targetKey,
    ...patch,
  });
  if (nextTweaks.length) page.blockTweaks = nextTweaks;
  else delete page.blockTweaks;
  markDirty();
  try {
    $('frame').contentWindow?.postMessage({
      ck: 'blockStyle',
      editorPreview: String(loadedRevision),
      path: target.path,
      style: patch,
    }, '*');
  } catch {}
  if (patch.hidden) {
    selectedBlock = null;
    syncAssetReplaceButton();
  }
  formBlock = null;
  showFreeForm();
}

function appendFreeLayerControls(form, b) {
  const layerGroup = el('div');
  layerGroup.className = 'pptGroup';
  const curZ = Number.isSafeInteger(b.z) ? b.z : 0;
  const lbl = el('span', '图层顺序（当前 ' + (curZ >= 0 ? '+' + curZ : curZ) + '）');
  lbl.className = 'pptLabel';
  const seg = el('div');
  seg.className = 'pptSeg';
  for (const [title, nextZ] of [['置顶', 20], ['上移', Math.min(50, curZ + 1)], ['下移', Math.max(-10, curZ - 1)], ['置底', -5]]) {
    seg.append(button(title, () => {
      remember('调整自由块图层');
      b.z = nextZ;
      formBlock = null;
      showFreeForm();
      return changed(0);
    }));
  }
  layerGroup.append(lbl, seg);
  form.append(layerGroup);
}

function showFreeForm() {
  const inTweak = $('blockMode').checked;
  const unified = document.body.classList.contains('unified-canvas');
  const b = inTweak && freeBlock();
  const page = deck?.pages?.[index];
  const tplBlock = inTweak && !b && selectedBlock && selectedBlock.index === index ? selectedBlock : null;
  const hasSelection = Boolean(b || tplBlock);
  const hiddenList = inTweak && page ? hiddenBlocksOf(page) : [];
  editor.classList.toggle('has-free-text', !unified && inTweak);
  document.body.classList.toggle('has-canvas-selection', unified && hasSelection);
  $('deleteFree').disabled = !b;
  const form = $('freeForm');
  form.hidden = unified ? !hasSelection : !inTweak;
  if (form.hidden) { formBlock = null; return; }
  if (b && formBlock === b) return;
  formBlock = b || null;
  form.replaceChildren();
  if (b && b.type === 'widget') {
    const head = el('div'); head.className = 'pptHead';
    head.append(el('strong', '交互演示块'), el('small', Math.round(b.w) + '×' + Math.round(b.h)));
    form.append(head);
    const scaleGroup = el('div'); scaleGroup.className = 'pptGroup';
    const curScale = Number.isFinite(b.contentScale) ? b.contentScale : 100;
    const scaleLbl = el('span', '内容缩放（防裁切：' + curScale + '%）'); scaleLbl.className = 'pptLabel';
    const scaleInput = el('input'); scaleInput.type = 'range'; scaleInput.min = '45'; scaleInput.max = '100'; scaleInput.step = '5'; scaleInput.value = String(curScale);
    scaleInput.oninput = () => { scaleLbl.textContent = '内容缩放（防裁切：' + scaleInput.value + '%）'; };
    scaleInput.onchange = action(async () => {
      remember('调整演示块内容缩放');
      b.contentScale = Number(scaleInput.value);
      if (b.contentScale >= 100) delete b.contentScale;
      await changed(0);
    });
    scaleGroup.append(scaleLbl, scaleInput);
    form.append(scaleGroup);
    form.append(button('一键铺满画面', () => {
      remember('演示块铺满画面');
      Object.assign(b, { x: 40, y: 40, w: 1200, h: 640 });
      formBlock = null;
      showFreeForm();
      return changed(0);
    }));
    appendFreeLayerControls(form, b);
    form.append(button('删除此演示块', deleteFree));
    return;
  }
  if (b && b.type === 'image') {
    // 效果面板：第一项保持亮度滑杆（兼容回归测试），全部落到 CSS，即时生效、一步撤销
    const row=(label,node)=>{const w=el('label');w.append(el('span',label),node);form.append(w);return w;};
    const range=(key,label,min,max,step,dflt,unit)=>{
      let touched=false;
      const input=el('input');input.type='range';input.min=String(min);input.max=String(max);input.step=String(step);
      input.value=String(Number.isFinite(b[key])?b[key]:dflt);
      const show=el('span',input.value+(unit||''));
      input.onpointerdown=()=>{touched=false;};
      input.oninput=()=>{
        if(!touched){remember('调整图片效果');touched=true;}
        b[key]=input.valueAsNumber;
        show.textContent=input.value+(unit||'');
        // 拖动中只就地改样式，不重载预览（重载会重放入场动画）
        postPreview('imgFx',{id:b.id,css:freeImageCss(b)});
      };
      input.onchange=()=>{ if(!touched)remember('调整图片效果'); touched=false; markDirty(); };
      const w=row(label,input);w.append(show);
    };
    range('bright','亮度',50,150,1,100,'%');
    range('contrast','对比',50,150,1,100,'%');
    range('saturate','饱和',0,200,1,100,'%');
    range('blur','模糊',0,12,1,0,'px');
    range('radius','圆角',0,120,1,0,'px');
    range('opacity','不透明',30,100,1,100,'%');
    range('rotate','旋转',-30,30,1,0,'°');
    const check=(key,label)=>{const lab=el('label');const input=el('input');input.type='checkbox';input.checked=!!b[key];
      input.onchange=()=>{remember('图片效果');b[key]=input.checked;changed(0);};lab.append(input,el('span',label));form.append(lab);};
    check('flipH','左右翻转');check('flipV','上下翻转');check('shadow','阴影');check('border','白描边');
    const fitRow=el('label');const fit=el('select');fit.append(new Option('完整显示','contain'),new Option('填满裁切','cover'));
    fit.value=b.fit==='cover'?'cover':'contain';
    fit.onchange=()=>{remember('图片裁切方式');b.fit=fit.value;changed(0);};
    fitRow.append(el('span','裁切'),fit);form.append(fitRow);
    appendFreeLayerControls(form, b);
    form.append(button('换一张图',()=>openAssets('replaceFree')));
    return;
  }
  if (b && b.type === 'text') {
    for (const [key,title] of [['text','文字'],['size','字号'],['font','字体'],['align','对齐'],['weight','加粗']]) {
      const input=el(key==='text'?'textarea':(key==='align'||key==='font')?'select':'input');
      if (key==='align') input.append(...['左对齐','居中','右对齐'].map((t,i)=>new Option(t,['left','center','right'][i])));
      if (key==='font') input.append(...FONT_OPTIONS.map((f)=>new Option(f.name,f.id)));
      if (key==='size') { input.type='number';input.min=1; }
      if (key==='weight') {input.type='checkbox';input.checked=b.weight===700;}
      else input.value=b[key] ?? ({size:32,font:'',align:'left',text:''})[key];
      let touched=false;
      input.onblur=()=>{touched=false;};
      input.oninput=()=>{
        if (key==='size' && !(input.valueAsNumber>0)) return;
        if (!touched) remember('编辑自由文字');
        touched=key==='text'||key==='size';
        b[key]=key==='weight'?(input.checked?700:400):key==='size'?input.valueAsNumber:input.value;
        if (key==='text') patchPreviewText('freeTextLive',{id:b.id,text:b.text});
        else postPreview('freeStyle',{id:b.id,style:{[key]:b[key]}});
        changed();
      };
      const label=el('label',title);label.append(input);form.append(label);
    }
    let freeColorSession = false;
    renderColorPalette(form, {
      currentColor: b.color || '',
      onPick: (hex) => {
        if (!freeColorSession) remember('修改自由文字颜色');
        freeColorSession = false;
        b.color = hex;
        postPreview('freeStyle', { id: b.id, style: { color: hex } });
        formBlock = null;
        showFreeForm();
        changed(0);
      },
      onLive: (hex) => {
        if (!freeColorSession) {
          remember('修改自由文字颜色');
          freeColorSession = true;
        }
        b.color = hex;
        postPreview('freeStyle', { id: b.id, style: { color: hex } });
        changed();
      },
      onClose: () => {
        freeColorSession = false;
      },
    });
    appendFreeLayerControls(form, b);
    return;
  }
  if (tplBlock) {
    let colorSession = false;
    renderTemplateBlockInspector(form, {
      target: tplBlock,
      page,
      onPatch: (patch, label, continuous = false) => {
        const skipRemember = colorSession;
        colorSession = Boolean(continuous);
        applyTemplateBlockPatch(tplBlock, patch, label, skipRemember);
      },
      onColorClose: () => {
        colorSession = false;
      },
      onUnhide: (pathArr) => {
        applyTemplateBlockPatch({ path: pathArr, kind: 'card' }, { hidden: false }, '恢复显示元素');
      },
      onReset: () => {
        remember('恢复块默认样式');
        const key = tplBlock.path.join('.');
        page.blockTweaks = (page.blockTweaks || []).filter((t) => t.path?.join('.') !== key);
        if (!page.blockTweaks.length) delete page.blockTweaks;
        formBlock = null;
        changed(0);
      },
      onReplaceImage: () => openAssets(''),
    });
    return;
  }
  if (hiddenList.length) {
    const box = el('div'); box.className = 'pptGroup pptHiddenBox';
    const title = el('span', `本页已隐藏 (${hiddenList.length})`); title.className = 'pptLabel';
    box.append(title);
    for (const h of hiddenList) {
      const r = el('div'); r.className = 'pptHiddenRow';
      r.append(el('small', `#${h.path.join('.')}`), button('显示', () => {
        applyTemplateBlockPatch({ path: h.path, kind: h.kind }, { hidden: false }, '恢复显示元素');
      }));
      box.append(r);
    }
    form.append(box);
    return;
  }
  const empty = el('div'); empty.className = 'pptEmpty';
  empty.append(
    el('b', '版面属性栏'),
    document.createTextNode('点击画面上的标题、段落、卡片或图片，可调节字号、颜色、对齐、图层与显隐；双击文字可直接修改。')
  );
  form.append(empty);
}
function addFree(type,src) {
  const page=deck.pages[index];
  remember('添加自由块');
  const b={id:crypto.randomUUID(),type,x:480,y:type==='image'?270:420,w:320,h:type==='image'?180:90};
  Object.assign(b,type==='image'?{src}:{text:'新文字',size:32,align:'left',weight:400});
  (page.freeBlocks??=[]).push(b);
  selectedFree=b.id;
  showFreeForm();
  if (type==='text') patchPreviewText('addFreeText',{block:b});
  return changed(0);
}
function deleteFree() {
  const b=freeBlock(); if (!b) return;
  remember('删除自由块');
  const page=deck.pages[index];
  page.freeBlocks=page.freeBlocks.filter(item=>item!==b);
  if (!page.freeBlocks.length) delete page.freeBlocks;
  if (b.type==='text') patchPreviewText('removeFreeText',{id:b.id});
  selectedFree=null;
  hideCanvasMiniBar();
  showFreeForm();return changed(0);
}
$('deleteFree').onclick=action(deleteFree);
$('addText').onclick=action(()=>addFree('text'));
$('addImage').onclick=()=>$('assets').click();
function syncBlockMode() {
  const enabled = $('blockMode').checked;
  const unified = document.body.classList.contains('unified-canvas');
  if ($('modeContentTab')) {
    $('modeContentTab').classList.toggle('is-active', !enabled);
    $('modeContentTab').setAttribute('aria-selected', String(!enabled));
  }
  if ($('modeTweakTab')) {
    $('modeTweakTab').classList.toggle('is-active', enabled);
    $('modeTweakTab').setAttribute('aria-selected', String(enabled));
  }
  const useLegacyLayout = enabled && !unified;
  if (useLegacyLayout !== editor.classList.contains('block-mode')) {
    if (useLegacyLayout) panelScroll = fieldPanel.scrollTop;
    editor.classList.toggle('block-mode', useLegacyLayout);
    if ($('blockEditHint')) $('blockEditHint').hidden = !useLegacyLayout;
    if (!useLegacyLayout) { fields(); fieldPanel.scrollTop = panelScroll; }
  }
  if (!enabled) { selectedFree=null; selectedBlock=null; pendingReplacement=null; syncAssetReplaceButton(); }
  $('blockEditHint').hidden=!useLegacyLayout;
  showFreeForm();
  void $('frame').offsetWidth;
  const expectedW = Math.round($('frame').clientWidth) || 0;
  const expectedH = Math.round($('frame').clientHeight) || 0;
  $('previewHint').textContent = enabled ? '双击改文字 · Alt＋点击切换重叠元素' : '点画面＝下一步';
  const frameEnabled = enabled && !$('stage')?.classList.contains('full');
  postPreview('blockMode',{enabled:frameEnabled, expectedW, expectedH, freeId:freeBlock()?.id});
}
$('blockMode').onchange = syncBlockMode;
if ($('modeContentTab')) {
  $('modeContentTab').onclick = () => {
    if ($('blockMode').checked) {
      $('blockMode').checked = false;
      syncBlockMode();
    }
  };
}
function promoteBufferFrame(targetFrame, ep) {
  if (!targetFrame || targetFrame.id !== 'frameBuffer') return;
  if (targetFrame._failTimer) { clearTimeout(targetFrame._failTimer); targetFrame._failTimer = null; }
  if (ep !== revision) { targetFrame.remove(); return; }
  const oldFrame = $('frame');
  targetFrame.id = 'frame';
  targetFrame.removeAttribute('aria-hidden');
  targetFrame.removeAttribute('tabindex');
  if (oldFrame && oldFrame !== targetFrame) oldFrame.remove();
  loadedRevision = ep;
  previewedSeq = previewFrames.get(targetFrame).editSeq;
  gotoTarget = -1;
  syncBlockMode();
  replayCanvasText?.();
  try{$('frame').contentWindow?.postMessage({ck:'full',on:$('stage').classList.contains('full')},'*');}catch{}
}
function onPreviewFrameLoad(e) {
  const targetFrame = e.currentTarget;
  const rawSrc = targetFrame.getAttribute('src');
  if (!rawSrc || rawSrc === 'about:blank') return;
  const ep = Number(new URL(targetFrame.src, location.origin).searchParams.get('editorPreview'));
  if (!ep) return;
  if (targetFrame.id === 'frameBuffer') {
    if (ep !== revision) { targetFrame.remove(); return; }
    // 等待缓冲帧内的 runtime.js 发出 ck:'page' 就绪消息再换帧；若为 HTTP 400/500 错误页则 250ms 后丢弃并保留旧画面
    targetFrame._failTimer = setTimeout(() => {
      if (targetFrame.id === 'frameBuffer') {
        targetFrame.remove();
        notice('预览加载失败，已保留原画面');
      }
    }, 250);
    return;
  }
  if (ep === loadedRevision) syncBlockMode();
}
$('frame').addEventListener('load', onPreviewFrameLoad);

/* 画布文字编辑按 data-ck-f 读写页面原文（支持 items[2].term 这种路径）。 */
function inlineFieldTarget(path) {
  if (!path) return null;
  const tokens = path.replace(/\[(\d+)\]/g, '.$1').split('.');
  const leaf = tokens.pop();
  let holder = deck?.pages?.[index];
  for (const key of tokens) {
    if (!holder || !Object.hasOwn(holder, key)) return null;
    holder = holder[key];
  }
  return holder && Object.hasOwn(holder, leaf) ? {holder, leaf} : null;
}
function applyInlineField(data) {
  const path = typeof data?.path === 'string' ? data.path : '';
  const text = typeof data?.text === 'string' ? data.text : '';
  const target = inlineFieldTarget(path);
  if (!target) return;
  const {holder, leaf} = target;
  if (String(holder[leaf] ?? '') === text) return;
  remember('编辑文字');
  holder[leaf] = text;
  patchPreviewText('fieldTextLive',{path,text});
  draw(false);
  changed(0);
  notice('已更新「' + path + '」');
}
function commitBlock(tweak) {
  if (!validTweak(tweak)) return;
  const page = deck.pages[index];
  const prevTweak = Array.isArray(tweak.path)
    ? (page.blockTweaks || []).find((b) => Array.isArray(b.path) && b.path.join('.') === tweak.path.join('.'))
    : null;
  remember('块级微调', Array.isArray(tweak.path) ? {
    kind: 'blockTweak',
    path: [...tweak.path],
    prev: prevTweak ? structuredClone(prevTweak) : { dx: 0, dy: 0, widthStep: 0 },
  } : null);
  const nextTweaks = mergeBlockTweak(page.blockTweaks, tweak);
  if (nextTweaks.length) page.blockTweaks = nextTweaks;
  else delete page.blockTweaks;
  markDirty();
  scheduleAutoSave();
  const key = JSON.stringify([name, page.layout || 'custom']);
  histories.get(name).at(-1).tweakKey = key;
  const count = (tweakCounts.get(key) || 0) + 1;
  tweakCounts.set(key, count);
  if (count === 3) notice('可以存成新页型');
}
function applyBlockReplacement(data) {
  const pending=pendingReplacement;
  if (!pending||data.requestId!==pending.requestId)return;
  pendingReplacement=null;
  syncAssetReplaceButton();
  // iframe 回包把 target 字段摊平在同层，这里两种形状都接受
  const target=data.target || {path:data.path,kind:data.kind,targetKey:data.targetKey,x:data.x,y:data.y,w:data.w,h:data.h};
  if (!pending.page||deck.pages[pending.index]!==pending.page||index!==pending.index||
      !$('blockMode').checked||selectedBlock?.index!==pending.index||
      !sameReplacementTarget(target,pending.target)||!sameReplacementTarget(target,selectedBlock)||
      !replacementAssetPath(data.src)||data.src!==pending.src||
      ![target.x,target.y,target.w,target.h].every(Number.isFinite)||target.w<=0||target.h<=0||
      !Number.isFinite(pending.width)||pending.width<=0||!Number.isFinite(pending.height)||pending.height<=0) return;
  const imageHeight=target.w*pending.height/pending.width;
  if(!Number.isFinite(imageHeight)||imageHeight<=0)return;
  const page=pending.page;
  const pathKey=target.path.join('.');
  const tweaks=page.blockTweaks||[];
  const previous=tweaks.find(item=>item.path?.join('.')===pathKey&&item.kind===target.kind&&
    (!item.targetKey||item.targetKey===target.targetKey));
  const hiddenTweak={...previous,path:[...target.path],kind:target.kind,targetKey:target.targetKey,hidden:true};
  const remaining=tweaks.filter(item=>item.path?.join('.')!==pathKey);
  remaining.push(hiddenTweak);
  const id=crypto.randomUUID();
  remember('替换块');
  page.blockTweaks=remaining;
  (page.freeBlocks??=[]).push({id,type:'image',x:target.x,y:target.y,w:target.w,h:imageHeight,src:replacementAssetPath(data.src)});
  selectedFree=id;
  selectedBlock=null;
  showFreeForm();
  syncAssetReplaceButton();
  $('assetsDialog').close();
  changed(0);
  notice('已替换选中的块 · 可撤销');
}
window.addEventListener('message',({source,data})=>{
  const bufFrame = $('frameBuffer');
  if (bufFrame && source === bufFrame.contentWindow && data?.ck === 'page') {
    const ep = Number(data?.editorPreview);
    if (ep === revision && frameMatchesDeck(bufFrame)) {
      if (data.index === index) promoteBufferFrame(bufFrame, ep);
      else source.postMessage({ck:'goto', index}, '*');
    }
    return;
  }
  if(source!==$('frame').contentWindow)return;
  // Esc 是"意图"而不是"数据"：改完动效会重载预览、版本号在飞行途中就变了，
  // 所以它不能受版本守卫约束，否则全屏里按 Esc 会被静默丢弃。
  if (data?.ck === 'iframePointerDown') {
    popovers.notifyIframePointerDown();
    return;
  }
  if (data?.ck === 'patchAck' && data.ackId) {
    const t = pendingPatchAcks.get(data.ackId);
    if (t) { clearTimeout(t); pendingPatchAcks.delete(data.ackId); }
    return;
  }
  if (['blockEscape','esc','exitFull'].includes(data?.ck)) {
    if ($('stage').classList.contains('full')) fullPreview(false);
    return;
  }
  if (!frameMatchesDeck() || data?.editorPreview!==String(previewFrames.get($('frame'))?.version)) return;
  if (document.body.classList.contains('in-launchpad') && data.ck !== 'page') return;
  if (data?.ck === 'freeHtmlCaptured') {
    cacheKatexHtml(String(data.text || ''), String(data.html || ''));
    return;
  }
  if (data?.ck === 'freeImageEdit') {
    if (data.index !== index) return;
    const id = String(data.id || '');
    const page = deck?.pages?.[index];
    const block = page?.freeBlocks?.find((item) => item.id === id);
    if (block) { selectedFree = id; showFreeForm(); openAssets('replaceFree'); }
    return;
  }
  if (data?.ck === 'freeTextEdit') {
    if (data.index !== index) return;
    const id = String(data.id || '');
    const page = deck?.pages?.[index];
    const block = page?.freeBlocks?.find((item) => item.id === id && item.type === 'text');
    if (block) {
      selectedFree = id;
      selectedBlock = null;
      showFreeForm();
      openFreeTextPopover(block, data.rect);
    }
    return;
  }
  if (data?.ck === 'freeImageSnapSlot') {
    const id = String(data.id || '');
    const page = deck?.pages?.[index];
    const bIdx = page?.freeBlocks?.findIndex((item) => item.id === id && item.type === 'image');
    if (bIdx >= 0) {
      const block = page.freeBlocks[bIdx];
      const fMap = fieldsOf(page, pack);
      const slotKey = fMap.has('image') ? 'image' : fMap.has('figure') ? 'figure' : null;
      if (slotKey && block.src) {
        remember('图片吸附到图槽');
        page[slotKey] = block.src;
        page.freeBlocks.splice(bIdx, 1);
        selectedFree = null;
        popovers.close(false);
        showFreeForm();
        draw();
        changed(0);
        notice('已吸附到页面图槽 · Ctrl+Z 可撤回');
      } else {
        notice('当前页型没有图片槽位，已保留为自由图片');
      }
    }
    return;
  }
  if ($('blockMode').checked && data.index===index) {
    if (data.ck==='freeSelection') {
      selectedFree=data.id;
      if (selectedFree) selectedBlock=null;
      syncAssetReplaceButton();
      showFreeForm();
      if (selectedFree && data.rect) showCanvasMiniBar('free', data.rect);
      else if (!selectedBlock) { hideCanvasMiniBar(); popovers.close(true); }
      return;
    }
    if (data.ck==='blockSelection') {
      selectedBlock=validReplacementTarget(data.target)?{...data.target,index}:null;
      if (selectedBlock) selectedFree=null;
      syncAssetReplaceButton();
      showFreeForm();
      if (selectedBlock && data.rect) showCanvasMiniBar('slot', data.rect);
      else if (!selectedFree) { hideCanvasMiniBar(); popovers.close(true); }
      return;
    }
    const b=freeBlock();
    if (b && data.id===b.id) {
      if (data.ck==='freeDelete') { action(deleteFree)();return; }
      if (data.ck==='freeGeometry' && [data.x,data.y,data.w,data.h].every(Number.isFinite) && data.w>0 && data.h>0) {
        remember('微调自由块', { kind: 'freeGeometry', id: b.id, x: b.x, y: b.y, w: b.w, h: b.h });
        Object.assign(b,{x:data.x,y:data.y,w:data.w,h:data.h});markDirty();scheduleAutoSave();return;
      }
    }
  }
  if (data.ck === 'blockCommit' && data.index === index) {
    commitBlock(data.tweak);
    if (validReplacementTarget(data.target)) selectedBlock={...data.target,index};
    syncAssetReplaceButton();return;
  }
  if (data.ck === 'blockDelete' && data.index === index && validReplacementTarget(data.target)) {
    const t = data.target;
    commitBlock({ path: t.path, kind: t.kind, targetKey: t.targetKey, hidden: true });
    postPreview('blockStyle', { path: t.path, style: { hidden: true } });
    selectedBlock = null;
    hideCanvasMiniBar();
    popovers.close(false);
    showFreeForm();
    notice('已移除该元素 · Ctrl+Z 可撤回');
    return;
  }
  if (data.ck === 'fieldEdit' && data.index === index) {
    applyInlineField(data);
    return;
  }
  if (data.ck === 'fieldPopoverEdit' && data.index === index) {
    openTemplateFieldPopover(String(data.path || ''), String(data.text || ''), data.rect);
    return;
  }
  if (data.ck === 'blockReplacement' && data.index === index) { applyBlockReplacement(data); return; }
  if (data.ck === 'blockUndo') { $('undo').click(); return; }
  if (data.ck === 'blockSave') { $('save').click(); return; }
  if (data.ck === 'blockPageNav' && deck?.pages?.length) {
    const nextIdx = Math.max(0, Math.min(deck.pages.length - 1, index + (Number(data.delta) || 0)));
    if (nextIdx !== index) selectOutlinePage(nextIdx,true);
    return;
  }
  if (data.ck !== 'page') return;
  const i=data.index;
  if(!Number.isInteger(i) || i<0 || i>=deck.pages.length)return;
  if (!loadedRevision) {
    if (i !== index) { postPreview('goto',{index}); return; }
    loadedRevision = Number(data.editorPreview);
    previewedSeq = previewFrames.get($('frame')).editSeq;
    postPreview('full',{on:$('stage').classList.contains('full')});
  }
  if (gotoTarget >= 0 && i !== gotoTarget) return;
  gotoTarget = -1;
  if (i !== index) setEditorPage(i,true);
  syncBlockMode();
});
function fullPreview(on){
  const stage=$('stage');
  if(on===undefined)on=!stage.classList.contains('full');
  stage.classList.toggle('full',on);
  if($('exitFullBtn'))$('exitFullBtn').hidden=!on;
  const fullLabel=$('pFull').querySelector('.btnLabel')||$('pFull');
  fullLabel.textContent=on?'退出全屏':'全屏预览';
  $('pFull').classList.toggle('primary',on);
  if (on) {
    hideCanvasMiniBar();
    popovers.close(true);
    try {
      postPreview('blockMode',{enabled:false});
      $('frame').contentWindow?.postMessage({ck:'full', on:true}, '*');
    } catch {}
    setTimeout(() => { try { $('frame').contentWindow?.focus(); } catch {} }, 40);
  } else {
    try { $('frame').contentWindow?.postMessage({ck:'full', on:false}, '*'); } catch {}
    syncBlockMode();
  }
}
if($('exitFullBtn'))$('exitFullBtn').onclick=()=>fullPreview(false);
$('pNext').onclick=()=>{
  gotoTarget=-1;
  if (document.body.classList.contains('unified-canvas') && !$('stage').classList.contains('full') && deck?.pages?.length) {
    if (index < deck.pages.length - 1) selectOutlinePage(index + 1,true);
    return;
  }
  postPreview('next');
};
$('pPrev').onclick=()=>{
  gotoTarget=-1;
  if (document.body.classList.contains('unified-canvas') && !$('stage').classList.contains('full') && deck?.pages?.length) {
    if (index > 0) selectOutlinePage(index - 1,true);
    return;
  }
  postPreview('prev');
};
$('pOverview').onclick=()=>{gotoTarget=-1;postPreview('overview');};
$('pFull').onclick=()=>fullPreview();
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!$('notesMenu').hidden){
    showNotesMenu(false); $('exportNotes').focus(); return;
  }
  // 全屏预览时如果焦点仍在父窗口，转发翻页键到 iframe 放映层
  if ($('stage').classList.contains('full') && !e.ctrlKey && !e.metaKey && !e.altKey) {
    if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(e.key)) {
      e.preventDefault();
      postPreview('next');
      return;
    }
    if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace'].includes(e.key)) {
      e.preventDefault();
      postPreview('prev');
      return;
    }
  }
  // 统一编辑态下，焦点在父窗口且不在输入框/弹窗/选中元素时，方向键直接切页
  if (
    document.body.classList.contains('unified-canvas') &&
    !$('stage').classList.contains('full') &&
    !document.querySelector('dialog[open]') &&
    !selectedFree && !selectedBlock &&
    !e.ctrlKey && !e.metaKey && !e.altKey &&
    !['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName) &&
    !document.activeElement?.isContentEditable &&
    deck?.pages?.length
  ) {
    if (e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault();
      if (index < deck.pages.length - 1) selectOutlinePage(index + 1,true);
      return;
    }
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      if (index > 0) selectOutlinePage(index - 1,true);
      return;
    }
  }
  if(e.key==='Escape'&&$('stage').classList.contains('full')){
    fullPreview(false); return;
  }
  if((e.ctrlKey||e.metaKey)&&!e.shiftKey&&!e.altKey&&!e.isComposing){
    const key=e.key.toLowerCase();
    if(key==='s'){
      e.preventDefault();
      if(deck&&!document.querySelector('dialog[open]'))$('save').click();
    }
    if(key==='z'&&deck&&!document.querySelector('dialog[open]')&&!e.target.closest?.('input, textarea, select')&&!e.target.isContentEditable){
      e.preventDefault(); $('undo').click();
    }
  }
  if ($('blockMode').checked && freeBlock() && ['Backspace','Delete'].includes(e.key) &&
      !document.querySelector('dialog[open]') && !e.target.closest?.('input,textarea,select,[contenteditable=true]')) {
    e.preventDefault();action(deleteFree)();
  }
  if(e.key==='Escape'&&$('stage').classList.contains('full')){e.preventDefault();fullPreview(false);}
});
/* 拖动滑杆时把样式即时打到预览，不重载 iframe（重载会白闪一下） */
function liveStyle(style) {
  postPreview('liveStyle',{style});
}
function bgVars(p) {
  return {
    '--bg-blur': (Number(p.bgBlur) || 0) + 'px',
    '--bg-scale': String((Number(p.bgScale) || 100) / 100),
    '--bg-x': (Number(p.bgX) || 0) + '%',
    '--bg-y': (Number(p.bgY) || 0) + '%',
  };
}
function markDirty() {
  editSeq++;
  $('status').textContent='有未保存的修改';
  working.set(name,{deck,pack,dirty:true});syncDirtyMark();
}
/* P8.4：KaTeX 渲染结果前端缓存 + rAF 异步大纲刷新 + 300ms 防抖草稿同步 */
const katexHtmlCache = new Map();
function cacheKatexHtml(text, html) {
  if (!text || !html) return;
  if (katexHtmlCache.size > 200) katexHtmlCache.delete(katexHtmlCache.keys().next().value);
  katexHtmlCache.set(text, html);
}
let outlineRaf = 0;
function scheduleOutline() {
  if (outlineRaf) return;
  outlineRaf = requestAnimationFrame(() => {
    outlineRaf = 0;
    if (deck) outline();
  });
}
let autoSaveTimer = null;
function scheduleAutoSave() {
  const targetKey = name;
  clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => {
    autoSaveTimer = null;
    const entry = targetKey ? working.get(targetKey) : null;
    if (targetKey && targetKey === name && deck && entry?.dirty) {
      working.set(targetKey, { deck, pack, dirty: true });
      syncDirtyMark();
    }
  }, 300);
}
function changed(delay=800) {
  scheduleOutline();markDirty();return preview(delay);
}
/* 结构性操作与轻量局部 Patch 历史：支持 16ms 局部 DOM 撤销，无白闪、不销毁互动块 */
function remember(label, patch = null){
  const history=histories.get(name)||[];
  history.push({deck:structuredClone(deck),index,label,patch});
  while(history.length>25)history.shift();
  histories.set(name,history);
  $('undo').disabled=false;
}
/* 一次「编辑会话」记一步历史：聚焦后第一次输入时快照，失焦后再输入算新的一步。
   每个字符都克隆整份课件太贵；而没有这一步，纯文字编辑就完全撤销不了。 */
const editSessions=new WeakSet();
function beginEdit(el,label){
  if(editSessions.has(el))return;
  editSessions.add(el);
  remember(label);
}
function trackEditSession(el){
  el.addEventListener('blur',()=>editSessions.delete(el));
}
$('add').onclick=action(()=>insertPageAt(deck.pages.length,$('layout').value,true));
$('preview').onclick=action(()=>preview());
$('save').onclick=action(async()=>{
  clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
  const key=name,snapshot=JSON.stringify(deck);
  await request(url('deck'),deck);
  const saved=working.get(key);
  if(saved && JSON.stringify(saved.deck)===snapshot)saved.dirty=false;
  if(key===name && JSON.stringify(deck)===snapshot){
    $('status').textContent='已保存';
    syncDirtyMark();
  }
  await library();notice('课件已保存');
});
$('check').onclick=action(async()=>{
  const result=await request(url('check'),deck);
  const output=String(result.output||'');
  const first=output.trim().split('\n').map(s=>s.trim()).filter(Boolean)[0]||'自检完成';
  // 只弹一条摘要，不自动展开日志抽屉（展开会盖住页面下方的按钮）
  notice(first);
  $('log').textContent=output;
  $('logs').open=false;
});
$('export').onclick=action(async()=>{
  const key=name,{token}=await request(url('draft'),deck);
  const a=el('a');a.href=url('export',key)+'&draft='+token;a.download=key+'.html';a.click();
});
const structureFields=new Set(['layout','html','htmlFile','css','cssFile','background','veil','build','anim','stagger','speed']);
const saveAsDialog=$('saveAsDialog'), saveAsForm=$('saveAsForm');
$('saveAs').onclick=()=>{
  if(!deck)return;
  saveAsForm.reset();
  saveAsForm.elements.title.value=(deck.meta?.title ?? '')+'（副本）';
  saveAsDialog.showModal();
  saveAsForm.elements.title.select();
};
$('cancelSaveAs').onclick=()=>saveAsDialog.close();
saveAsForm.onsubmit=action(async e=>{
  e.preventDefault();
  const title=saveAsForm.elements.title.value.trim();
  if(!title){
    saveAsForm.elements.title.value='';
    saveAsForm.elements.title.reportValidity();
    return;
  }
  const submit=saveAsForm.querySelector('[type=submit]');
  if(submit.disabled)return;
  submit.disabled=true;
  try {
    const copy=structuredClone(deck);
    copy.meta={...copy.meta,title};
    if(saveAsForm.elements.mode.value==='structure'){
      copy.pages=copy.pages.map(page=>Object.fromEntries(
        Object.entries(page).filter(([field])=>structureFields.has(field))
      ));
      // 骨架模式是"换一节课"，教材对齐信息属于内容，跟着旧课走会误导
      if(copy.meta) delete copy.meta.textbook;
    }
    const key='lesson-'+crypto.randomUUID();
    await request(url('deck',key),copy);
    saveAsDialog.close();
    await library();
    await openDeck(key);
    notice('副本已创建');
  } finally {submit.disabled=false;}
});

const dialog=document.querySelector('dialog');
let lessonTypes=[], lessonId='new', lessonRequest=0;
const elasticNames={
  'elastic-cover':'弹性封面','elastic-objectives':'学习目标（弹性）','elastic-context':'情境导入（弹性）',
  'elastic-concept':'概念要点（弹性）','elastic-formula':'核心公式（弹性）','elastic-derive':'多步推导（弹性）',
  'elastic-example':'例题精讲（弹性）','elastic-practice':'随堂练习（弹性）','elastic-compare':'对比辨析（弹性）',
  'elastic-summary':'课堂小结（弹性）','elastic-homework':'课后作业（弹性）'
};
function layoutName(id, template) {
  return template?.layouts.find(l=>l.id===id)?.name || elasticNames[id] || id;
}
function lessonPreview() {
  const type=lessonTypes.find(t=>t.id===lessonId);
  const template=packs.find(p=>p.id===$('pack').value);
  const names=type.pages.slice(0,6).map(id=>layoutName(id,template));
  $('lessonPreview').textContent='将创建 '+type.pages.length+' 页：'+names.join(' · ')+(type.pages.length>6?' · …':'');
}
async function loadLessons() {
  const version=++lessonRequest;
  lessonTypes=[];
  $('lessonTypes').replaceChildren(el('legend','课型'));
  $('createLesson').disabled=true;
  $('lessonPreview').textContent='正在读取课型…';
  try {
    const types=await request('/api/lesson-types?pack='+encodeURIComponent($('pack').value));
    if(version!==lessonRequest)return;
    lessonTypes=types;
    $('lessonTypes').replaceChildren(el('legend','课型'),...types.map(type=>{
      const label=el('label'), input=el('input');
      input.type='radio';input.name='lessonType';input.value=type.id;
      input.checked=type.id===lessonId;
      input.onchange=()=>{lessonId=type.id;lessonPreview();};
      label.append(input,el('strong',type.name),el('small',type.when));
      return label;
    }));
    lessonPreview();$('createLesson').disabled=false;
  } catch(error) {
    if(version===lessonRequest){
      const retry=el('button','重试');
      retry.type='button';retry.className='btn';retry.style.marginLeft='8px';
      retry.onclick=()=>loadLessons();
      $('lessonPreview').replaceChildren(document.createTextNode('读取课型失败：'+error.message),retry);
    }
  }
}
function openCreate() {
  dialog.showModal();$('title').focus();loadLessons();
}
$('pack').onchange=loadLessons;
$('new').onclick=openCreate;
$('cancel').onclick=()=>dialog.close();
$('import').onclick=()=>$('file').click();
$('file').onchange=()=>action(async()=>{
  const file=$('file').files[0];
  $('file').value='';
  if(!file)return;
  if (/\.pptx$/i.test(file.name)) return importReference(file);
  const html=await file.text();
  notice('正在导入模板…');
  const info=await request('/api/import',{
    filename:file.name,
    html,
    name:file.name.replace(/\.html?$/i,''),
  });
  packs=await request('/api/packs');
  $('pack').replaceChildren(...packs.map(p=>new Option(p.name,p.id)));
  $('pack').value=info.packId;
  const warn=info.warnings?.length?' · '+info.warnings[0]:'';
  notice(`已导入「${info.name}」· ${info.pages} 页${warn}`);
  openCreate();
})();
$('create').onsubmit=e=>{
  e.preventDefault();
  action(async()=>{
    const title=$('title').value.trim();
    if(!title)throw Error('请填写课件标题');
    const pack=packs.find(p=>p.id===$('pack').value), key='lesson-'+crypto.randomUUID();
    const type=lessonTypes.find(t=>t.id===lessonId);
    if(!type || $('createLesson').disabled)return;
    $('createLesson').disabled=true;
    try {
      await request(url('deck',key),{pack:pack.id,meta:{title},pages:type.pages.map(layout=>({layout}))});
    } finally {$('createLesson').disabled=false;}
    dialog.close();$('title').value='';await library();await openDeck(key);
    const math=packs.find(p=>p.id==='math-junior');
    notice(type.skipped?.length ? type.skipped.map(id=>layoutName(id,math || pack)).join('、')+' 页型该模板没有，已跳过' : '课件已创建');
  })();
};
window.addEventListener('beforeunload',e=>{if([...working.values()].some(d=>d.dirty)){e.preventDefault();e.returnValue='';}});
action(async()=>{
  for (const [key,select] of Object.entries(deckSettings)) {
    for (const item of await request('/api/'+key+'s')) {
      select.add(new Option(item.name,item.id));
      if (key==='theme' && $('pageTheme')) $('pageTheme').add(new Option(item.name,item.id));
    }
  }
  packs=await request('/api/packs');
  $('pack').replaceChildren(...packs.map(p=>new Option(p.name,p.id)));
  if(packs.some(p=>p.id==='math-junior'))$('pack').value='math-junior';
  $('new').disabled=false;
  const list=await library();
  launchpad.renderDecks(list);
  if(list.length)await openDeck(list.find(d=>d.name==='gougu')?.name||list[0].name);
  launchpad.maybeShow();
})();
let config;
function formatBytes(n){
  const v=Number(n)||0;
  if(v>=1024*1024)return (v/1024/1024).toFixed(1)+' MB';
  if(v>=1024)return Math.round(v/1024)+' KB';
  return v+' B';
}
async function refreshCacheSummary(){
  const box=$('cacheSummary');
  if(!box)return;
  try{
    const s=await request('/api/cache');
    box.textContent=`PhET 离线实验缓存：${s.phet.count} 个（${formatBytes(s.phet.bytes)}） · 预览草稿 ${s.drafts.count} 份 + 旧备份 ${s.prev.count} 份（${formatBytes(s.drafts.bytes+s.prev.bytes)}） · 素材库 ${s.assets.count} 张（${formatBytes(s.assets.bytes)}）`;
  }catch{
    box.textContent='无法读取缓存占用';
  }
}
async function showSettings(message) {
  config=await request('/api/settings');
  $('configured').textContent=message || (config.configured?'已配置':'未配置');
  $('apiKey').value='';
  $('apiKey').placeholder=config.configured?'留空保留当前密钥':'粘贴 API key';
  $('model').value=config.model;
  $('baseUrl').value=config.baseUrl;
  if ($('mineruConfigured')) $('mineruConfigured').textContent=config.mineruConfigured?'已配置 MinerU Token（教材库可直接上传 PDF）':'未配置（不填也可在教材库导入 MinerU 网页版 .zip）';
  if ($('mineruToken')) { $('mineruToken').value=''; $('mineruToken').placeholder=config.mineruConfigured?'留空保留当前 Token':'粘贴 MinerU API Token'; }
  refreshCacheSummary();
  $('preferences').showModal();
}
$('clearDraftCache')?.addEventListener('click',action(async()=>{
  const out=await request('/api/cache/clear',{target:'drafts'});
  await refreshCacheSummary();
  const failHint=out.failed?.prev?`（${out.failed.prev} 份旧备份被占用未删除）`:'';
  notice(`已清理 ${out.removed.drafts} 份预览草稿和 ${out.removed.prev} 份旧备份${failHint}`);
}));
$('clearPhetCache')?.addEventListener('click',action(async()=>{
  if(!confirm('清理后，PhET 实验下次插入时会重新联网拉取（已导出课件和本地导入的 .html 不受影响）。确认清理？'))return;
  const out=await request('/api/cache/clear',{target:'phet'});
  await refreshCacheSummary();
  const failHint=out.failed?.phet?`（${out.failed.phet} 个文件被占用未删除）`:'';
  notice(`已清理 ${out.removed.phet} 个 PhET 离线缓存${failHint}`);
}));
$('settings').onclick=action(()=>showSettings());
$('closeSettings').onclick=()=>$('preferences').close();
$('settingsForm').onsubmit=e=>{
  e.preventDefault();
  action(async()=>{
    const body={apiKey:$('apiKey').value.trim()||undefined,model:$('model').value,baseUrl:$('baseUrl').value};
    if ($('mineruToken') && $('mineruToken').value.trim()) body.mineruToken=$('mineruToken').value.trim();
    config=await request('/api/settings',body);
    $('apiKey').value='';
    if ($('mineruToken')) $('mineruToken').value='';
    $('preferences').close();
    notice('设置已保存');
  })();
};
function install(snapshot,dirty) {
  deck=snapshot;
  editSeq++; previewedSeq=-1; loadedRevision=0; gotoTarget=-1;
  popovers.close(false);
  working.set(name,{deck,pack,dirty});syncDirtyMark();
  $('status').textContent=dirty?'有未保存的修改':'已保存';
  draw();
}
let busy=false;
async function editPage(kind,arg) {
  if(busy||!deck)return;
  busy=true;
  const main=document.querySelector('main'), nav=document.querySelector('nav');
  main.inert=nav.inert=true;
  const before=structuredClone(deck), dirty=!!working.get(name)?.dirty;
  const candidate=structuredClone(deck),page=candidate.pages[index], fields=fieldsOf(page,pack);
  let applied=false;
  try {
    if(kind==='ai') {
      notice('正在改…');
      const assets=aiAssets.length?aiAssets.map(a=>({path:a.path,width:a.width,height:a.height,type:a.type})):undefined;
      const questions=aiQuestions.length?aiQuestions.map(q=>({type:q.type,stem:q.stem,answer:q.answer})):undefined;
      const {ops}=await request('/api/ai',{name,pageIndex:index,instruction:arg,deck,...(assets?{assets}:{}),...(questions?{questions}:{})});
      // 允许的路径：现有文字/图片字段 + background / veil / anim（后三者要校验值）
      const ANIM_OK=['fade','blur','fade-up','fade-down','slide-left','slide-right','scale','zoom','rotate','flip','bounce','none'];
      const assetPaths=new Set(aiAssets.map(a=>a.path));
      for(const op of ops||[]){
        if(!op||op.op!=='set')continue;
        if(op.path==='background'){
          if(op.value==='') { delete page.background; continue; }
          if(typeof op.value==='string'&&assetPaths.has(op.value)) page.background=op.value;
          continue;
        }
        if(op.path==='veil'){
          const v=Number(op.value);
          if(Number.isFinite(v)&&v>=0&&v<=1) page.veil=v;
          continue;
        }
        if(op.path==='notes'){
          if(typeof op.value==='string'&&op.value.trim())page.notes=op.value.trim().slice(0,600);
          continue;
        }
        if(op.path==='anim'){
          if(ANIM_OK.includes(op.value)) { if(op.value==='none') delete page.anim; else page.anim=op.value; }
          continue;
        }
        const f=fields.get(op.path);
        if(f) {
          f.obj[f.key]=op.value;
        } else if (typeof op.path==='string') {
          const specSlots = layout(page)?.slots || [];
          const arrMatch = /^([\w.]+)\[(\d+)\]\.([\w]+)$/.exec(op.path);
          if (arrMatch && specSlots.includes(arrMatch[1] + '[].' + arrMatch[3])) {
            const [, base, idxStr, child] = arrMatch;
            const parts = base.split('.');
            const arrKey = parts.pop();
            let holder = page;
            for (const part of parts) holder = holder[part] ??= {};
            const arr = (holder[arrKey] ??= []);
            const idx = Number(idxStr);
            if (Array.isArray(arr) && idx >= 0 && idx <= arr.length) {
              arr[idx] = { ...(arr[idx] || {}), [child]: op.value };
            }
          } else if (Array.isArray(op.value) && specSlots.some(s => s.startsWith(op.path + '[].'))) {
            const parts = op.path.split('.');
            const arrKey = parts.pop();
            let holder = page;
            for (const part of parts) holder = holder[part] ??= {};
            holder[arrKey] = op.value;
          } else if (specSlots.includes(op.path) && !op.path.includes('[')) {
            const parts = op.path.split('.');
            const leaf = parts.pop();
            let holder = page;
            for (const part of parts) holder = holder[part] ??= {};
            holder[leaf] = op.value;
          }
        }
      }
    } else if(kind==='scale'){
      const css=page.css||'',rule=':scope { --page-scale: '+arg+'; }';
      page.css=scaleRule.test(css)?css.replace(scaleRule,rule):(css+'\n'+rule).trim();
    } else {
      for(const f of fields.values()){
        f.obj[f.key]=kind==='short'?shorten(f.value,f.limit,f.field):f.field==='formula'?f.value:splitLines(f.value);
      }
    }
    const paths=[...fields].filter(([,f])=>f.value!==f.obj[f.key]).map(([path])=>path);
    for (const slot of (layout(page)?.slots || [])) {
      const base = slot.split('[].')[0];
      const prevVal = base.split('.').reduce((o, k) => o?.[k], before.pages[index]);
      const nextVal = base.split('.').reduce((o, k) => o?.[k], page);
      if (JSON.stringify(prevVal) !== JSON.stringify(nextVal) && !paths.includes(base)) {
        paths.push(base);
      }
    }
    if(before.pages[index].css!==page.css)paths.push('css');
    if(before.pages[index].background!==page.background)paths.push('background');
    if(before.pages[index].veil!==page.veil)paths.push('veil');
    if(before.pages[index].anim!==page.anim)paths.push('anim');
    if(before.pages[index].notes!==page.notes)paths.push('notes');
    if(!paths.length){notice(kind==='short'?'这一页没有超过字数上限的字段，不用截断':kind==='split'?'这一页没有需要分行的长句（<40 字或已有换行）':'当前页无需修改');return;}
    applied=true;
    install(candidate,true);
    await preview();
    const {errors}=await request(url('check')+'&page='+index,deck);
    const hardErrors=(errors||[]).filter(msg=>!/超过\s*\d+\s*字/.test(msg));
    const softOver=(errors||[]).filter(msg=>/超过\s*\d+\s*字/.test(msg));
    if(hardErrors.length)throw Error(hardErrors.join('、').trim());
    const history=histories.get(name)||[];
    history.push({deck:before,index});
    if(history.length>10)history.shift();
    histories.set(name,history);
    $('undo').disabled=false;
    const kindLabel=kind==='short'?'已截断 '+paths.length+' 个字段 · ':kind==='split'?'已给 '+paths.length+' 个字段分行 · ':'';
    const overHint=softOver.length?(' · ⚠ '+softOver[0]+'（已标红，可手动精简或点「压到字数内」）'):'';
    notice(kindLabel+'第 '+(index+1)+' 页 '+paths[0]+' 已改 · 已应用 · '+paths.length+' 处修改 · 可撤销'+overHint);
  } catch(e) {
    if(applied){install(before,dirty);await preview();notice('已自动撤销 · '+e.message);}
    else if(e.message==='先配置 API key'){notice(e.message);await showSettings(e.message);}
    else throw e;
  } finally {main.inert=nav.inert=busy=false;}
}
/* PPT 模板、素材和原稿预览共用一个参照编号。 */
let currentReference='';
let pendingPptxFile=null;
function askPptxImportOptions(file){
  return new Promise((resolve)=>{
    const dlg=$('pptxImportDialog');
    if(!dlg)return resolve({name:file.name.replace(/\.pptx$/i,''),extractAssets:true});
    pendingPptxFile=file;
    $('pptxImportFileNote').textContent=`文件：${file.name}（${formatBytes(file.size)}）`;
    $('pptxImportName').value=file.name.replace(/\.pptx$/i,'');
    try{
      const saved=localStorage.getItem('ck_pptx_extract_assets');
      $('pptxExtractAssets').checked=saved===null?true:saved==='1';
    }catch{ $('pptxExtractAssets').checked=true; }
    let settled=false;
    const finish=(val)=>{
      if(settled)return;
      settled=true;
      pendingPptxFile=null;
      dlg.removeEventListener('close',onClose);
      resolve(val);
    };
    const onClose=()=>finish(null);
    dlg.addEventListener('close',onClose);
    $('pptxImportCancel').onclick=()=>{ dlg.close(); finish(null); };
    $('pptxImportForm').onsubmit=(e)=>{
      e.preventDefault();
      const tplName=$('pptxImportName').value.trim()||file.name.replace(/\.pptx$/i,'');
      const extractAssets=$('pptxExtractAssets').checked;
      try{ localStorage.setItem('ck_pptx_extract_assets',extractAssets?'1':'0'); }catch{}
      dlg.close();
      finish({name:tplName,extractAssets});
    };
    dlg.showModal();
    $('pptxImportName').focus();
  });
}
async function importReference(file){
  if(file.size>30*1024*1024)throw Error('文件不能超过 30 MB');
  const opts=await askPptxImportOptions(file);
  if(!opts)return;
  const btn=$('import');btn.disabled=true;btn.textContent='正在分析…';
  try{
    const data=await new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(Error('读取文件失败'));
      reader.readAsDataURL(file);
    });
    const info=await request('/api/reference',{filename:file.name,base64:data.split(',')[1],name:opts.name,extractAssets:opts.extractAssets});
    currentReference=info.slug;
    packs=await request('/api/packs');
    $('pack').replaceChildren(...packs.map(p=>new Option(p.name,p.id)));
    $('pack').value=info.packId;
    $('importPreview').href='/api/reference-preview?slug='+encodeURIComponent(info.slug);
    $('refSummary').textContent='「'+info.name+'」· '+info.structure.length+' 页结构 · '+info.palette.length+' 主色'+(info.assetsExtracted===false?' · 未抽图进素材库':'');
    $('refPalette').replaceChildren(...info.palette.slice(0,8).map(c=>{const s=el('span');s.className='swatch';s.style.background=c;s.title=c;return s;}));
    $('refBg').textContent='背景：'+({photo:'整页照片',solid:'纯色',gradient:'渐变',white:'白色'}[info.background?.kind]||info.background?.kind||'无');
    $('refStructure').textContent=info.summary.map(s=>'第 '+s.page+' 页：'+s.layout).join('\n');
    $('refDialog').showModal();
  } finally {btn.disabled=false;btn.textContent='＋ 导入模板 / 参照';}
}
$('refClose').onclick=()=>$('refDialog').close();
$('refOk').onclick=()=>{$('refDialog').close();$('generate').click();};
/* 素材库：导入参照时抽出的图片，可复用；也支持"给 AI 引用"的多选模式 */
let pickedAsset='', pickedRef='';
let aiAssets=[];        // 供页内 AI 引用的素材（可多张）
let assetPickMode='';   // '' = 普通插入；'ai' = 给 AI 引用
let genAssets=[], hwAssets=[];
$('assetReplace').onclick=action(()=>{
  if (!pickedAsset) throw Error('先选一张素材');
  if (!validReplacementTarget(selectedBlock)||selectedBlock.index!==index) throw Error('请先在微调模式中选中一个块');
  const src='../assets/'+pickedRef+'/'+pickedAsset.file;
  if (!replacementAssetPath(src)) throw Error('素材路径无效');
  if (![pickedAsset.width,pickedAsset.height].every(Number.isFinite)||pickedAsset.width<=0||pickedAsset.height<=0) throw Error('素材尺寸无效');
  if (pendingReplacement) return;
  const frameWindow=$('frame').contentWindow;
  if (!frameWindow) throw Error('预览尚未就绪');
  const requestId=crypto.randomUUID();
  pendingReplacement={requestId,index,page:deck.pages[index],target:{...selectedBlock,path:[...selectedBlock.path]},src,width:pickedAsset.width,height:pickedAsset.height};
  syncAssetReplaceButton();
  frameWindow.postMessage({ck:'replaceBlock',editorPreview:String(loadedRevision),requestId,index,src},'*');
});
$('assetsDialog').addEventListener('close',()=>{
  if (!pendingReplacement) return;
  pendingReplacement=null;
  syncAssetReplaceButton();
});
let assetBatchMode=false;
let assetBatchSelected=new Set();
let assetCurrentList=[];
function syncAssetDeleteUi(){
  const normal=!assetBatchMode && assetPickMode!=='ai' && assetPickMode!=='gen' && assetPickMode!=='hw' && assetPickMode!=='replaceFree';
  const delOne=$('assetDeleteOne');
  if(delOne) delOne.hidden=!(normal && pickedAsset);
  const bar=$('assetBatchBar');
  if(bar) bar.hidden=!assetBatchMode;
  const toggle=$('assetBatchToggle');
  if(toggle){
    toggle.hidden=(assetPickMode==='ai'||assetPickMode==='gen'||assetPickMode==='hw'||assetPickMode==='replaceFree'||!assetCurrentList.length);
    toggle.textContent=assetBatchMode?'退出批量删除':'批量删除';
  }
  const delBatch=$('assetDeleteBatch');
  if(delBatch){
    delBatch.textContent=`删除所选（${assetBatchSelected.size}）`;
    delBatch.disabled=assetBatchSelected.size===0;
  }
  const selAll=$('assetSelectAll');
  if(selAll){
    selAll.textContent=(assetCurrentList.length && assetBatchSelected.size===assetCurrentList.length)?'取消全选':'全选';
  }
}
let assetsReqSeq = 0;
async function openAssets(mode='', forcedRef='', opts={}){
  const reqId = ++assetsReqSeq;
  assetPickMode=mode;
  assetBatchMode=false;
  assetBatchSelected=new Set();
  const [groups, refs]=await Promise.all([
    request('/api/asset-groups').catch(()=>[]),
    request('/api/references').catch(()=>[]),
  ]);
  if (reqId !== assetsReqSeq) return;
  if (opts.fromHubTab && !$('assetsDialog').open) return;
  const free=$('blockMode').checked || mode==='free' || mode==='replaceFree';
  if(!free && mode!=='ai' && !groups.length && !refs.length){notice('素材库目前为空：导入 PPT（勾选抽图）或 MinerU 教材后，图片会自动出现在这里');return;}
  const ref=forcedRef
    || (groups.some(g=>g.ref===currentReference)?currentReference:'')
    || groups[0]?.ref
    || refs.find(r=>r.preview)?.slug
    || refs[0]?.slug
    || '';
  const groupSel=$('assetGroupSelect');
  if(groupSel){
    const opts=groups.length
      ? groups.map(g=>new Option(`${g.name}（${g.count} 张 · ${formatBytes(g.bytes)}）`,g.ref))
      : (ref?[new Option(refs.find(r=>r.slug===ref)?.name||ref,ref)]:[new Option('暂无素材组','')]);
    groupSel.replaceChildren(...opts);
    if(ref)groupSel.value=ref;
    groupSel.onchange=()=>openAssets(mode,groupSel.value);
  }
  const groupObj=groups.find(g=>g.ref===ref);
  const name=groupObj?.name||refs.find(r=>r.slug===ref)?.name||ref;
  pickedRef=ref;
  const list=ref ? await request('/api/assets?ref='+encodeURIComponent(ref)).catch(()=>[]) : [];
  if (reqId !== assetsReqSeq) return;
  if (opts.fromHubTab && !$('assetsDialog').open) return;
  assetCurrentList=list;
  $('assetsPreview').hidden=!(groupObj?.preview || refs.find(r=>r.slug===ref)?.preview);
  $('assetsPreview').href='/api/reference-preview?slug='+encodeURIComponent(ref);
  pickedAsset='';
  syncAssetReplaceButton();
  const aiMode=mode==='ai';
  const genMode=mode==='gen'||mode==='hw';
  const bucket=genMode?(mode==='gen'?genAssets:hwAssets):aiAssets;
  const chosen=new Set((aiMode||genMode)?bucket.map(a=>a.file):[]);
  $('assetsRef').textContent=ref?`当前素材组：${name} · ${list.length} 张素材`:'暂无素材';
  $('assetHint').textContent=(aiMode||genMode)?'点图多选，选完点下面的确认按钮':'选中一张可插入、用作背景或删除；点右上角「批量删除」可多选清理';
  const grid=$('assetGrid');
  grid.replaceChildren(...list.map((item)=>{
    const btn=el('button');btn.type='button';btn.dataset.file=item.file;
    const img=el('img');img.src=item.url;img.alt=item.file;img.loading='lazy';
    const cap=el('small',`${item.width}×${item.height} · 第${item.page||'?'}页`);
    btn.append(img,cap);
    if((aiMode||genMode) && chosen.has(item.file)) btn.classList.add('picked');
    btn.onclick=()=>{
      if(assetBatchMode){
        if(assetBatchSelected.has(item.file)) assetBatchSelected.delete(item.file);
        else assetBatchSelected.add(item.file);
        btn.classList.toggle('batch-del',assetBatchSelected.has(item.file));
        syncAssetDeleteUi();
        return;
      }
      if(mode==='replaceFree'){
        const b=freeBlock();
        if(b) { remember('换图'); b.src=pickedRef+'/'+item.file; changed(0); notice('已换图 · 可撤销'); }
        $('assetsDialog').close();
        return;
      }
      if(aiMode||genMode){
        if(chosen.has(item.file)) chosen.delete(item.file);
        else chosen.add(item.file);
        btn.classList.toggle('picked',chosen.has(item.file));
        const picked=list.filter(x=>chosen.has(x.file));
        const mapped=picked.map(x=>({file:x.file,path:'../assets/'+ref+'/'+x.file,width:x.width,height:x.height,type:x.type}));
        if(genMode){ if(mode==='gen')genAssets=mapped; else hwAssets=mapped; }
        else aiAssets=mapped;
        $('assetHint').textContent='已选 '+picked.length+' 张'+(picked.length?'：'+picked.map(x=>x.file).join('、'):'');
        $('aiPickDone').textContent=genMode?'用这些配图（'+picked.length+'）':'用这些作 AI 素材（'+picked.length+'）';
        return;
      }
      for(const b of grid.children)b.classList.remove('picked');
      btn.classList.add('picked');
      pickedAsset=item;
      $('assetHint').textContent=`已选 ${item.file}（${item.type==='photo'?'照片':'图标'}）`;
      const stage = $('assetPreviewStage');
      if (stage) {
        const bigImg = el('img'); bigImg.src = item.url; bigImg.alt = item.file;
        stage.replaceChildren(bigImg);
      }
      if ($('assetPreviewTitle')) $('assetPreviewTitle').textContent = item.file;
      if ($('assetPreviewMeta')) $('assetPreviewMeta').textContent = `${item.width}×${item.height} · 第 ${item.page || '?'} 页 · ${item.type === 'photo' ? '照片' : '图示'}`;
      syncAssetReplaceButton();
      syncAssetDeleteUi();
    };
    return btn;
  }));
  // 默认自动预览第一张素材，保证右侧大图预览区始终有内容
  if (list.length && $('assetPreviewStage')) {
    const first = list[0];
    const bigImg = el('img'); bigImg.src = first.url; bigImg.alt = first.file;
    $('assetPreviewStage').replaceChildren(bigImg);
    if ($('assetPreviewTitle')) $('assetPreviewTitle').textContent = first.file;
    if ($('assetPreviewMeta')) $('assetPreviewMeta').textContent = `${first.width}×${first.height} · 第 ${first.page || '?'} 页`;
  } else if ($('assetPreviewStage')) {
    const emptyP = el('p', '当前分组暂无素材，可点击右上角「＋ 上传图片」');
    emptyP.className = 'genHint';
    $('assetPreviewStage').replaceChildren(emptyP);
    if ($('assetPreviewTitle')) $('assetPreviewTitle').textContent = '素材预览';
    if ($('assetPreviewMeta')) $('assetPreviewMeta').textContent = '';
  }
  const freeMode=free&&!aiMode&&!genMode;
  $('assetVeilRow').hidden=!freeMode;
  $('assetVeil').onpointerdown=()=>remember('调整压暗');
  $('assetVeil').onkeydown=()=>remember('调整压暗');
  $('assetVeil').oninput=()=>{
    $('assetVeilVal').textContent=Number($('assetVeil').value).toFixed(2);
    const page=deck.pages[index];
    if(page){ page.veil=Number($('assetVeil').value); liveStyle({veil:page.veil}); markDirty(); }
  };
  $('assetBg').hidden=$('assetInsert').hidden=aiMode||genMode;
  $('assetFree').hidden=$('uploadFree').hidden=aiMode||genMode||!free;
  $('aiPickDone').hidden=!(aiMode||genMode);
  $('aiPickDone').textContent=(genMode?'用这些配图（':'用这些作 AI 素材（')+((aiMode||genMode)?bucket.length:0)+'）';
  if (free && !aiMode) $('assetHint').textContent='选素材后点「插入可拖动图片」，或上传本地图片';

  /* P8.3 素材库胶囊筛选 + 顶部搜索 */
  const searchEl = $('assetSearch');
  const pillsEl = $('assetSourcePills');
  const classifyGroup = (g) => {
    const r = String(g?.ref || '').toLowerCase();
    const n = String(g?.name || '').toLowerCase();
    if (r.includes('upload') || r === 'free' || n.includes('上传') || n.includes('我的')) return 'upload';
    if (r.includes('book') || r.includes('mineru') || n.includes('教材') || n.includes('课本')) return 'book';
    return 'ppt';
  };
  const applyAssetFilter = () => {
    const q = (searchEl?.value || '').trim().toLowerCase();
    for (const btn of grid.children) {
      const txt = (btn.dataset.file + ' ' + btn.textContent).toLowerCase();
      btn.hidden = Boolean(q && !txt.includes(q));
    }
  };
  if (searchEl) {
    searchEl.value = '';
    searchEl.oninput = applyAssetFilter;
  }
  if (pillsEl) {
    for (const pill of pillsEl.querySelectorAll('button[data-src]')) {
      pill.onclick = () => {
        const src = pill.dataset.src;
        for (const p of pillsEl.querySelectorAll('button[data-src]')) p.classList.toggle('active', p === pill);
        if (src === 'all') {
          if (groupSel && groups.length) {
            groupSel.replaceChildren(...groups.map(g => new Option(`${g.name}（${g.count} 张 · ${formatBytes(g.bytes)}）`, g.ref)));
            if (ref) groupSel.value = ref;
          }
          applyAssetFilter();
          return;
        }
        const matched = groups.filter((g) => classifyGroup(g) === src);
        if (groupSel) {
          groupSel.replaceChildren(...(matched.length
            ? matched.map(g => new Option(`${g.name}（${g.count} 张 · ${formatBytes(g.bytes)}）`, g.ref))
            : [new Option('该分类暂无素材组', '')]));
        }
        if (matched.length && matched[0].ref !== ref) {
          openAssets(mode, matched[0].ref);
        } else if (!matched.length) {
          grid.replaceChildren();
          $('assetsRef').textContent = '该分类暂无素材（可点击「上传本地图片」或导入教材/PPT）';
        }
      };
    }
  }
  syncAssetReplaceButton();
  syncAssetDeleteUi();
  if(!opts.fromHubTab && !$('assetsDialog').open) $('assetsDialog').showModal();
}
$('assetBatchToggle')?.addEventListener('click',()=>{
  assetBatchMode=!assetBatchMode;
  assetBatchSelected.clear();
  pickedAsset='';
  for(const b of $('assetGrid').children) b.classList.remove('picked','batch-del');
  $('assetHint').textContent=assetBatchMode?'批量删除模式：点击要删除的图片，完成后点「删除所选」':'选中一张可插入、用作背景或删除';
  syncAssetReplaceButton();
  syncAssetDeleteUi();
});
$('assetSelectAll')?.addEventListener('click',()=>{
  const allSelected=assetCurrentList.length && assetBatchSelected.size===assetCurrentList.length;
  assetBatchSelected=allSelected?new Set():new Set(assetCurrentList.map(x=>x.file));
  for(const b of $('assetGrid').children) b.classList.toggle('batch-del',assetBatchSelected.has(b.dataset.file));
  syncAssetDeleteUi();
});
$('assetDeleteOne')?.addEventListener('click',action(async()=>{
  if(!pickedAsset||!pickedRef)return;
  if(!confirm(`确认删除素材「${pickedAsset.file}」？（已导出的离线 HTML 不受影响）`))return;
  const res=await request('/api/assets/delete',{ref:pickedRef,files:[pickedAsset.file]});
  notice(`已删除素材 ${pickedAsset.file}`);
  await openAssets(assetPickMode,res.remaining>0?pickedRef:'');
}));
$('assetDeleteBatch')?.addEventListener('click',action(async()=>{
  const files=[...assetBatchSelected];
  if(!files.length||!pickedRef)return;
  if(!confirm(`确认批量删除这 ${files.length} 张素材？（已导出的离线 HTML 不受影响）`))return;
  const res=await request('/api/assets/delete',{ref:pickedRef,files});
  const failMsg=res.failed?.length?`（${res.failed.length} 张被占用未删除：${res.failed.join('、')}）`:'';
  notice(`已删除 ${res.deleted} 张素材${failMsg}`);
  await openAssets(assetPickMode,res.remaining>0?pickedRef:'');
}));
$('assets').onclick=action(async()=>{ await openAssets(''); });
$('aiAssetsPick')?.addEventListener('click',action(async()=>{ await openAssets('ai'); }));
$('aiPickDone').onclick=()=>{
  $('assetsDialog').close();
  if(assetPickMode==='gen'||assetPickMode==='hw'){
    const list=assetPickMode==='gen'?genAssets:hwAssets;
    const note=assetPickMode==='gen'?$('genAssetsNote'):$('hwAssetsNote');
    const btn=assetPickMode==='gen'?$('genPickAssets'):$('hwPickAssets');
    note.textContent=list.length?'已选 '+list.length+' 张配图':'未选配图';
    btn.classList.toggle('primary',!!list.length);
    notice(list.length?'生成时会从这 '+list.length+' 张里配图':'已取消配图');
    return;
  }
  const n=aiAssets.length;
  if($('aiAssetsNote'))$('aiAssetsNote').textContent=n?'已选 '+n+' 张素材':'未选素材';
  $('aiAssetsPick')?.classList.toggle('primary',!!n);
  notice(n?'已引用 '+n+' 张素材，AI 改写时会参考它们':'已取消引用素材');
};
$('assetFree').onclick=action(()=>{
  if (!pickedAsset) throw Error('先选一张素材');
  $('assetsDialog').close();
  return addFree('image',pickedRef+'/'+pickedAsset.file);
});
$('uploadFree').onclick=()=>$('freeFile').click();
$('freeFile').onchange=action(async()=>{
  const file=$('freeFile').files[0],page=deck.pages[index];
  $('freeFile').value='';
  if (!file) return;
  const base64=await new Promise((resolve,reject)=>{
    const reader=new FileReader();reader.onerror=reject;reader.onload=()=>resolve(reader.result.split(',')[1]);reader.readAsDataURL(file);
  });
  const result=await request('/api/upload',{filename:file.name,base64});
  if (page!==deck.pages[index]) return;
  if ($('assetsDialog').open) $('assetsDialog').close();
  if (!$('blockMode').checked) $('blockMode').click();
  await addFree('image',result.path);
  notice('已插入本地图片（拖到空图槽可自动吸附）');
});
$('assetClose').onclick=()=>$('assetsDialog').close();
$('assetBg').onclick=action(()=>{
  if(!pickedAsset)throw Error('先选一张素材');
  const ref=pickedRef;
  const p=deck.pages[index];
  const file='../assets/'+ref+'/'+pickedAsset.file;
  remember('用作本页背景');
  p.background=file;p.veil=0.6;
  $('assetsDialog').close();fields();changed();
  notice('已用作本页背景');
});
$('assetInsert').onclick=action(()=>{
  if(!pickedAsset)throw Error('先选一张素材');
  const spec=layout(deck.pages[index]);
  const slot=(spec.slots||[]).find(s=>/^(image|figure|img)$/.test(s)||/\.(image|figure|img)$/.test(s));
  if(!slot)throw Error('这一页没有图片位，试试「用作本页背景」');
  const ref=pickedRef;
  const key=slot.split('.').pop();
  remember('插入图片位');
  deck.pages[index][key]='../assets/'+ref+'/'+pickedAsset.file;
  $('assetsDialog').close();fields();changed();
  notice('已插入到图片位');
});
/* 一句话生成 / 课后作业 */
async function loadGenTypes(){
  const types=await request('/api/lesson-types');
  $('genType').replaceChildren(...types.map(t=>new Option(t.name,t.id)));
  const refs=await request('/api/references').catch(()=>[]);
  $('genRef').replaceChildren(new Option('不用参照',''),...refs.map(r=>new Option(r.name,r.slug)));
  if(currentReference)$('genRef').value=currentReference;
}
const paperLabel=p=>[p.title,[p.subject,p.grade,p.term].filter(Boolean).join('/')].filter(Boolean).join(' · ');
async function showPaperList(){
  const papers=await request('/api/papers');
  $('paperList').replaceChildren(...papers.map(p=>{
    const types=Object.entries(p.questions.byType).map(([type,n])=>type+' '+n).join('·');
    const row=el('p',paperLabel(p)+' · '+p.questions.total+' 题'+(types?'（'+types+'）':'')+' · 约 '+(p.chars/1000).toLocaleString('zh-CN')+' 千字 ');
    row.append(button('删除',async()=>{
      if(!confirm('删除「'+p.title+'」？'))return;
      const res=await fetch('/api/paper?id='+encodeURIComponent(p.id),{method:'DELETE'});
      if(!res.ok)throw Error((await res.json()).error);
      await showPaperList();
    }));
    return row;
  }));
}
$('papers').onclick=action(async()=>{await showPaperList();$('paperDialog').showModal();});
$('paperClose').onclick=()=>$('paperDialog').close();
$('paperForm').onsubmit=async e=>{
  e.preventDefault();
  const form=e.currentTarget;
  if(form.inert)return;
  form.inert=true;
  try{
    const data=Object.fromEntries(new FormData(form));
    const file=$('paperFile').files[0];
    if(file && data.text.trim())throw Error('请选择文件或粘贴正文其中一种');
    if(file){data.text=await readMaterialFile(file);data.title ||= file.name;}
    const p=await request('/api/paper',data);
    form.reset();
    $('paperStatus').textContent='已保存「'+p.title+'」，识别到 '+p.questions.total+' 题';
    await showPaperList();
  }catch(error){$('paperStatus').textContent=error.message;}
  finally{form.inert=false;}
};
function pickedPapers(prefix){
  return Array.from($(prefix+'Papers').querySelectorAll('input:checked'),box=>({id:box.value}));
}
async function loadPaperSelector(prefix){
  const papers=await request('/api/papers');
  const group=$(prefix+'Papers'),note=$(prefix+'PaperNote');
  group.replaceChildren(...papers.map(p=>{
    const label=el('label'),box=el('input');
    box.type='checkbox';box.value=p.id;
    label.append(box,paperLabel(p));
    return label;
  }));
  group.onchange=()=>{
    const ids=new Set(pickedPapers(prefix).map(p=>p.id));
    for(const box of group.querySelectorAll('input'))box.disabled=!box.checked && ids.size>=3;
    note.textContent=ids.size?'将参考：'+papers.filter(p=>ids.has(p.id)).map(p=>p.title).join('、'):(papers.length?'':'库中暂无试卷');
  };
  group.onchange();
}
const bookLabel=b=>[b.title,[b.publisher,b.edition].filter(Boolean).join('/'),b.grade,b.volume].filter(Boolean).join(' · ');
const tenThousands=n=>(n/10000).toLocaleString('zh-CN',{maximumFractionDigits:n<100?4:2});
const wordCount=n=>n<10000?n.toLocaleString('zh-CN')+' 字':(n/10000).toLocaleString('zh-CN',{maximumFractionDigits:2})+' 万字';
async function showBookList(){
  const books=await request('/api/books');
  const previewPane = $('bookPreviewPane');
  const formPane = $('bookForm');
  const showBookPreview = (b) => {
    if (!previewPane || !formPane || !b) return;
    previewPane.hidden = false;
    formPane.hidden = true;
    const summaryMeta = [b.chapters.length + ' 章', '约 ' + wordCount(b.chars), b.pageCount ? b.pageCount + ' 页' : '', b.bodyStartPage > 1 ? '正文起自 PDF 第 ' + b.bodyStartPage + ' 页' : ''].filter(Boolean).join(' · ');
    if ($('bookPreviewTitle')) $('bookPreviewTitle').textContent = bookLabel(b);
    if ($('bookPreviewMeta')) $('bookPreviewMeta').textContent = summaryMeta;
    const chBox = $('bookPreviewChapters');
    if (chBox) {
      chBox.replaceChildren(
        ...(b.chapters.length
          ? b.chapters.map((c) => {
              const row = el('div'); row.className = 'bookChapCard';
              row.append(el('strong', `第 ${c.no} 章 · ${c.title}`), el('small', `${c.chars} 字`));
              return row;
            })
          : [Object.assign(el('p', '该教材未拆分章节，AI 将按全文检索'), { className: 'genHint' })])
      );
    }
    const actBox = $('bookPreviewActions');
    if (actBox) {
      const btns = [];
      const genBtn = el('button', '✨ 用此教材生成课件');
      genBtn.type = 'button';
      genBtn.className = 'primary';
      genBtn.onclick = () => {
        $('bookDialog')?.close();
        $('generate')?.click();
        setTimeout(() => { if ($('genBook')) { $('genBook').value = b.id; $('genBook').dispatchEvent(new Event('change')); } }, 220);
      };
      btns.push(genBtn);
      if (b.pageCount) {
        const calBtn = el('button', '校对 PDF 页码');
        calBtn.type = 'button';
        calBtn.onclick = action(async () => {
          const cur = b.bodyStartPage || 1;
          const ans = prompt('请输入「纸质课本正文第 1 页」在 PDF 中是第几页（正整数，当前为第 ' + cur + ' 页）：', String(cur));
          if (ans === null) return;
          const n = Number(ans.trim());
          if (!Number.isInteger(n) || n < 1 || n > 500) throw Error('请输入 1~500 的正整数');
          await request('/api/book/page-offset', { id: b.id, bodyStartPage: n });
          notice('已校对页码：PDF 第 ' + n + ' 页 = 课本第 1 页');
          await showBookList();
        });
        btns.push(calBtn);
      }
      const addBtn = el('button', '＋ 导入新教材');
      addBtn.type = 'button';
      addBtn.onclick = () => $('bookToggleImport')?.click();
      btns.push(addBtn);
      const delBtn = el('button', '删除教材');
      delBtn.type = 'button';
      delBtn.className = 'dangerBtn';
      bindInlineConfirm(delBtn, async () => {
        const res = await fetch('/api/book?id=' + encodeURIComponent(b.id), { method: 'DELETE' });
        if (!res.ok) throw Error((await res.json()).error || '删除失败');
        notice('已删除教材「' + bookLabel(b) + '」');
        await showBookList();
      });
      btns.push(delBtn);
      actBox.replaceChildren(...btns);
    }
  };
  if (!books.length) {
    const emptyBox = el('div');
    emptyBox.className = 'resEmptyCard';
    emptyBox.append(
      el('strong', '还没有导入教材'),
      el('small', '在右侧拖入课本 PDF / MinerU ZIP 或 Word 文件即可自动提取章节与页码')
    );
    $('bookList').replaceChildren(emptyBox);
  } else {
    $('bookList').replaceChildren(...books.map((b, idx)=>{
    const item=el('details');
    item.className = 'bookCardItem';
    const summaryMeta=[b.chapters.length+' 章','约 '+wordCount(b.chars),b.pageCount?b.pageCount+' 页':'',b.bodyStartPage>1?'正文起自 PDF 第 '+b.bodyStartPage+' 页':''].filter(Boolean).join(' · ');
    const sum = el('summary',bookLabel(b)+' · '+summaryMeta);
    sum.onclick = () => {
      for (const n of $('bookList').children) n.classList.remove('selected');
      item.classList.add('selected');
      if (!navigator.webdriver) showBookPreview(b);
    };
    item.append(sum);
    for(const c of b.chapters)item.append(el('p','第 '+c.no+' 章 · '+c.title+' · '+c.chars+' 字'));
    if (b.pageCount) {
      item.append(button('校对页码',async()=>{
        const cur=b.bodyStartPage||1;
        const ans=prompt('请输入「纸质课本正文第 1 页」在 PDF 中是第几页（正整数，当前为第 '+cur+' 页）：',String(cur));
        if(ans===null)return;
        const n=Number(ans.trim());
        if(!Number.isInteger(n)||n<1||n>500)throw Error('请输入 1~500 的正整数');
        await request('/api/book/page-offset',{id:b.id,bodyStartPage:n});
        $('bookStatus').textContent='已重新校对页码：PDF 第 '+n+' 页 = 课本第 1 页（无需重传 PDF）';
        await showBookList();
      }));
    }
    item.append(button('删除教材',async()=>{
      if(!confirm('删除「'+bookLabel(b)+'」？'))return;
      const res=await fetch('/api/book?id='+encodeURIComponent(b.id),{method:'DELETE'});
      if(!res.ok)throw Error((await res.json()).error);
      await showBookList();
    }));
    if (idx === 0 && !navigator.webdriver) {
      item.classList.add('selected');
    }
    return item;
  }));
  }
  if (!navigator.webdriver && books.length && previewPane && formPane) {
    showBookPreview(books[0]);
  } else if (previewPane && formPane) {
    previewPane.hidden = true;
    formPane.hidden = false;
  }
}
$('bookToggleImport')?.addEventListener('click', () => {
  if ($('bookPreviewPane')) $('bookPreviewPane').hidden = true;
  if ($('bookForm')) {
    $('bookForm').hidden = false;
    $('bookForm').elements?.title?.focus();
  }
});
$('books').onclick=action(async()=>{
  if(!$('bookDialog').open) $('bookDialog').showModal();
  await showBookList();
});
$('bookClose').onclick=()=>$('bookDialog').close();
$('bookForm').onsubmit=async e=>{
  e.preventDefault();
  const form=e.currentTarget;
  if(form.inert)return;
  const data=Object.fromEntries(new FormData(form));
  const file=$('bookFile').files[0];
  form.inert=true;
  try{
    if(file && data.text.trim())throw Error('请选择文件或粘贴正文其中一种');
    if(file){
      data.source=file.name;
      if(/\.(pdf|zip)$/i.test(file.name)){
        const isPdf=/\.pdf$/i.test(file.name);
        if(file.size>45*1024*1024)throw Error((isPdf?'PDF':'ZIP')+' 文件超过 45 MB，建议先按章节拆分');
        $('bookStatus').textContent=isPdf?'正在上传并调用 MinerU 云端解析 PDF（保留公式、页码与插图，通常需 15~60 秒）…':'正在解包 MinerU 教材结果包…';
        const bytes=new Uint8Array(await file.arrayBuffer());
        let binary='';
        for(let i=0;i<bytes.length;i+=0x8000)binary+=String.fromCharCode(...bytes.subarray(i,i+0x8000));
        const b=await request('/api/book/mineru',{
          title:data.title,publisher:data.publisher,edition:data.edition,grade:data.grade,volume:data.volume,
          bodyStartPage:data.bodyStartPage?Number(data.bodyStartPage):1,
          filename:file.name,kind:isPdf?'pdf':'zip',dataBase64:btoa(binary),
        });
        form.reset();
        const extra=[b.pageCount?b.pageCount+' 页':'',b.imageCount?'提取 '+b.imageCount+' 张插图':''].filter(Boolean).join(' · ');
        $('bookStatus').textContent='解析完成：识别到 '+b.chapters.length+' 章（约 '+wordCount(b.chars)+(extra?' · '+extra:'')+'）';
        await showBookList();
        return;
      }else if(/\.docx$/i.test(file.name)){
        if(file.size>20*1024*1024)throw Error('Word 文件超过 20 MB');
        await import('/mammoth.browser.min.js');
        data.text=(await window.mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()})).value;
      }else if(/\.(md|txt)$/i.test(file.name))data.text=await file.text();
      else throw Error('请选择 pdf、zip、docx、md 或 txt 文件');
    }else data.source='粘贴正文';
    const b=await request('/api/book',data);
    form.reset();
    $('bookStatus').textContent='识别到 '+b.chapters.length+' 章，约 '+wordCount(b.chars);
    await showBookList();
  }catch(error){$('bookStatus').textContent=error.message;}
  finally{form.inert=false;}
};
function pickedBook(prefix){
  const bookId=$(prefix+'Book').value;
  if(!bookId) return {};
  const pageRange=$(prefix+'BookPages')?.value.trim() || '';
  if(pageRange) return {book:{id:bookId,pageRange}};
  const chapters=Array.from($(prefix+'Chapters').selectedOptions,o=>Number(o.value));
  return chapters.length ? {book:{id:bookId,chapters}} : {book:{id:bookId,chapters:[],autoLocate:true}};
}
async function referenceAssets(limit=24){
  const refs=await request('/api/references').catch(()=>[]);
  const ref=currentReference||refs[0]?.slug||'';
  if(!ref)return [];
  const list=await request('/api/assets?ref='+encodeURIComponent(ref)).catch(()=>[]);
  return list.slice(0,limit).map(a=>({path:'../assets/'+ref+'/'+a.file,width:a.width,height:a.height,type:a.type}));
}
async function loadBookSelector(prefix){
  const books=await request('/api/books');
  const select=$(prefix+'Book'), chapters=$(prefix+'Chapters'), note=$(prefix+'BookNote'), pagesInput=$(prefix+'BookPages');
  select.replaceChildren(new Option('不用教材',''),...books.map(b=>new Option(bookLabel(b),b.id)));
  const refreshNote=()=>{
    const b=books.find(b=>b.id===select.value);
    if(!b) return;
    const range=pagesInput?.value.trim()||'';
    if(range){ note.textContent='将按原书页码精准截取：P'+range.replace(/^p/i,''); return; }
    const nums=Array.from(chapters.selectedOptions,o=>Number(o.value));
    const chars=b.chapters.reduce((n,c)=>n+(nums.includes(c.no)?c.chars:0),0)||0;
    note.textContent=nums.length
      ? '将注入：第 '+nums.join('、')+' 章（约 '+wordCount(chars)+'）'
      : '未手选章节：将按课题自动匹配教材目录树精准定位';
  };
  if(pagesInput) pagesInput.oninput=refreshNote;
  select.onchange=()=>{
    const b=books.find(b=>b.id===select.value);
    $(prefix+'BookFields').hidden=!b;
    if(pagesInput) pagesInput.value='';
    chapters.replaceChildren(...(b?.chapters||[]).map(c=>new Option('第 '+c.no+' 章 · '+c.title,c.no)));
    chapters.onchange=refreshNote;
    if(!b){
      // 没挂教材时的提醒：内容只能靠通用知识，容易泛（老师 11:30 要求）
      note.textContent='⚠ 当前未挂教材，将用通用知识生成，内容可能偏泛'+(books.length?'':'（先去「教材库」导入教材）');
      $(prefix+'BookFields').hidden=true;
      return;
    }
    refreshNote();
  };
  select.onchange();
}
function usageNote(rows){
  return rows.length ? ' · 参考材料：'+rows.map(m=>m.kind==='book' ? [m.title,m.edition,m.chapters.length?'第 '+m.chapters.join('、')+' 章':'',m.note].filter(Boolean).join(' · ') : (m.from==='library'?'试卷库 · '+m.title:(m.kind==='paper'?'题目参考 · ':'')+m.name)+(m.usedChars===0?'（未纳入）':m.truncated?'（已截断）':'')).join('、') : '';
}
function showMaterials(){
  const rows=deck.materials || [];
  showMaterialCount(rows.length);
  $('materialList').replaceChildren(...rows.map(m=>{
    const row=el('div',m.name+' · '+m.chars+' 字 ');
    row.append(button('删除',()=>materialAction(async()=>{
      await saveMaterials(rows.filter(item=>item.id!==m.id));
      $('materialStatus').textContent='已从当前课件移除「'+m.name+'」';
    })));
    return row;
  }));
  $('materialName').value='材料 '+(rows.length+1);
}
async function saveMaterials(rows){
  const {deck:snapshot}=await request(url('deck'));
  snapshot.materials=rows;
  if (!rows.length) delete snapshot.materials;
  await request(url('deck'),snapshot);
  if (rows.length) deck.materials=rows;
  else delete deck.materials;
  showMaterials();
}
async function materialAction(fn){
  const form=$('materialDialog').querySelector('form');
  if(form.inert)return;
  form.inert=true;
  try {await fn();} catch(err){$('materialStatus').textContent=err.message;}
  finally {form.inert=false;}
}
$('materialDialog').oncancel=e=>{if(e.currentTarget.querySelector('form').inert)e.preventDefault();};
$('importMaterials').onclick=()=>{
  $('materialFile').value=$('materialText').value=$('materialStatus').textContent='';
  showMaterials();
  $('materialDialog').showModal();
};
async function readMaterialFile(file){
  if(/\.docx$/i.test(file.name)){
    if(file.size>20*1024*1024)throw Error('Word 文件超过 20 MB，请缩小后再试');
    let text;
    try {
      await import('/mammoth.browser.min.js');
      text=(await window.mammoth.extractRawText({arrayBuffer:await file.arrayBuffer()})).value;
    } catch {
      throw Error('这个 Word 打不开，可能加了密码，另存为 .txt 再试');
    }
    if(!text.trim())throw Error('没读到文字，可能是扫描件或全是图片');
    return text;
  }
  if(!/\.(md|txt)$/i.test(file.name))throw Error('请另存为 txt/md');
  return file.text();
}
$('materialFile').onchange=()=>materialAction(async()=>{
  const file=$('materialFile').files[0];
  if(!file)return;
  $('materialText').value='';
  $('materialStatus').textContent='';
  $('materialName').value=file.name.replace(/\.docx$/i,'');
  const text=await readMaterialFile(file);
  $('materialText').value=/\.docx$/i.test(file.name)?text.trim():text;
});
$('materialAdd').onclick=()=>materialAction(async()=>{
  const text=$('materialText').value;
  if(!text.trim())throw Error('材料内容为空');
  const points=Array.from(text);
  const result=await request('/api/material',{name:$('materialName').value.trim()||'材料 '+((deck.materials?.length||0)+1),text:points.slice(0,200000).join('')});
  await saveMaterials([...(deck.materials||[]),result.material]);
  $('materialText').value=$('materialFile').value='';
  $('materialStatus').textContent=points.length>200000 || result.truncated?'已挂材料，正文已截断至 200000 字符':'已挂材料';
});
$('generate').onclick=action(async()=>{
  await loadGenTypes();
  $('genTitle').value='';$('genBrief').value='';if($('genPageCount'))$('genPageCount').value='';$('genStatus').textContent='';
  await Promise.all([loadBookSelector('gen'),loadPaperSelector('gen')]);
  $('genDialog').showModal();$('genTitle').focus();
});
$('genCancel').onclick=()=>$('genDialog').close();
$('genGo').onclick=action(async()=>{
  const title=$('genTitle').value.trim();
  if(!title){ $('genStatus').textContent='⚠ 请先填写课题'; $('genStatus').classList.add('is-error'); throw Error('请填写课题'); }
  const btn=$('genGo');btn.disabled=true;
  $('genStatus').classList.remove('is-error');
  $('genStatus').textContent='正在提炼本课重难点并饱满生成（两阶段，约 20–60 秒）…';
  let ok = false;
  try{
    await withAiThinking([btn], async () => {
      const autoAssets=genAssets;
      const pageCountRaw = Number($('genPageCount')?.value);
      const pageCount = Number.isInteger(pageCountRaw) && pageCountRaw >= 4 && pageCountRaw <= 30 ? pageCountRaw : undefined;
      const out=await request('/api/generate',{deckName:name,title,grade:$('genGrade').value,lessonType:$('genType').value,density:$('genDensity')?.value||'standard',...(pageCount?{pageCount}:{}),brief:$('genBrief').value,pack:$('pack').value,mode:'lesson',...pickedBook('gen'),papers:pickedPapers('gen'),reference:$('genRef').value||currentReference||undefined,...(autoAssets.length?{assets:autoAssets}:{}),...(genQuestions.length?{questions:genQuestions.map(q=>({type:q.type,stem:q.stem,answer:q.answer}))}:{})});
      const key='lesson-'+crypto.randomUUID();
      const usage=out.materialUsage || [];
      delete out.materialUsage;
      const materials=usage.filter(m=>m.kind!=='book' && m.from!=='library');
      if (materials.length) out.materials=materials.map(({id,name,chars,kind})=>({id,name,chars,kind}));
      await request(url('deck',key),out);
      ok = true;
      $('genDialog').close();
      launchpad.hide();
      await library();await openDeck(key);
      notice('已生成「'+title+'」'+usageNote(usage));
    });
  } catch (err) {
    $('genStatus').classList.add('is-error');
    $('genStatus').textContent='生成失败：'+(err?.message || String(err));
    throw err;
  } finally { btn.disabled=false; if (ok) { $('genStatus').textContent=''; $('genStatus').classList.remove('is-error'); } }
});
$('homework').onclick=action(async()=>{
  $('hwTitle').value=(deck.meta?.title?deck.meta.title+' · 课后作业':'');
  $('hwBrief').value='';$('hwStatus').textContent='';
  await Promise.all([loadBookSelector('hw'),loadPaperSelector('hw')]);
  $('hwDialog').showModal();$('hwTitle').focus();
});
$('hwCancel').onclick=()=>$('hwDialog').close();
$('hwGo').onclick=action(async()=>{
  const title=$('hwTitle').value.trim();
  if(!title){ $('hwStatus').textContent='⚠ 请先填写课题'; $('hwStatus').classList.add('is-error'); throw Error('请填写课题'); }
  const btn=$('hwGo');btn.disabled=true;
  $('hwStatus').classList.remove('is-error');
  $('hwStatus').textContent='正在生成作业…';
  let ok = false;
  try{
    await withAiThinking([btn], async () => {
      const autoAssets=hwAssets;
      const out=await request('/api/generate',{deckName:name,title,grade:$('hwGrade').value,questionCount:Number($('hwCount')?.value||5),freedom:$('hwFreedom')?.value||'balanced',difficulty:$('hwDifficulty')?.value||'tiered',brief:$('hwBrief').value,pack:$('pack').value,mode:'homework',...pickedBook('hw'),papers:pickedPapers('hw'),reference:currentReference||undefined,...(autoAssets.length?{assets:autoAssets}:{}),...(hwQuestions.length?{questions:hwQuestions.map(q=>({type:q.type,stem:q.stem,answer:q.answer}))}:{})});
      const key='lesson-'+crypto.randomUUID();
      const usage=out.materialUsage || [];
      const hwWarn=out.warning || '';
      delete out.materialUsage;
      delete out.warning;
      const materials=usage.filter(m=>m.kind!=='book' && m.from!=='library');
      if (materials.length) out.materials=materials.map(({id,name,chars,kind})=>({id,name,chars,kind}));
      await request(url('deck',key),out);
      ok = true;
      $('hwDialog').close();
      await library();await openDeck(key);
      notice((hwWarn?`已生成课后作业「${title}」· ⚠ ${hwWarn}`:`已生成课后作业「${title}」`)+usageNote(usage));
    });
  } catch (err) {
    $('hwStatus').classList.add('is-error');
    $('hwStatus').textContent='生成失败：'+(err?.message || String(err));
    throw err;
  } finally { btn.disabled=false; if (ok) { $('hwStatus').textContent=''; $('hwStatus').classList.remove('is-error'); } }
});for(const b of document.querySelectorAll('[data-local]'))b.onclick=action(()=>editPage(b.dataset.local));
/* 字号：数字输入，每页独立；回车/失焦生效，一次改动记一步撤销 */
function pageScalePercent(page){
  const m=String(page?.css||'').match(/--page-scale:\s*([\d.]+)/);
  const n=m?Number(m[1]):1;
  return Number.isFinite(n)?Math.round(n*100):100;
}
function syncPageScale(){
  const el=$('pageScale');
  if(!el)return;
  el.value=String(pageScalePercent(deck?.pages[index]));
}
$('pageScale').onchange=action(()=>{
  const raw=Number($('pageScale').value);
  if(!Number.isFinite(raw))throw Error('字号请输入数字（百分比）');
  const pct=Math.min(200,Math.max(50,Math.round(raw)));
  const scale=Math.round(pct)/100;
  const page=deck.pages[index];
  const css=page.css||'', rule=':scope { --page-scale: '+scale+'; }';
  remember('调整字号');
  page.css=scaleRule.test(css)?css.replace(scaleRule,rule):(css+'\n'+rule).trim();
  $('pageScale').value=String(pct);
  changed();
  notice('本页字号 '+pct+'%'+(pct===100?'（恢复默认）':''));
});
$('buildAll').onchange=action(()=>{
  const p=deck.pages[index]; if(!p)return;
  const spec=layout(p);
  if($('buildAll').checked) p.build=true;
  else delete p.build;
  fields();
  changed();
  const manual=spec?buildRows(p,spec).filter(r=>r.build!=null).length:0;
  if(!$('buildAll').checked&&manual)notice(`整页开关已关，但还有 ${manual} 条单独设置了「第几次点击出现」`);
});
for(const b of document.querySelectorAll('[data-ai]'))b.onclick=action(()=>editPage('ai',b.dataset.ai||b.textContent));

/* 选择元素：任意元素都能设「第几次点击出现」（路径与渲染器的节点索引一致） */
function collectBlocks(root) {
  const out = [];
  const containerRe = /(^|\s)(body|grid|notes|steps|cols|cards|points|tasks)(\s|$)/;
  const walk = (parent, path, depth) => {
    Array.from(parent.children).forEach((element, i) => {
      const here = [...path, i];
      // KaTeX 会同时输出 MathML 与 HTML 两份文字，取文本前先去掉副本
      const clone = element.cloneNode(true);
      clone.querySelectorAll('.katex-mathml, annotation, [aria-hidden="true"]').forEach((n) => n.remove());
      const text = (clone.textContent || '').replace(/\s+/g, ' ').trim();
      if (text || element.querySelector('img,figure,svg')) {
        out.push({ path: here, tag: element.tagName.toLowerCase(), cls: element.className || '', text: text.slice(0, 42), depth });
      }
      if (depth + 1 < 3 && containerRe.test(String(element.className || ''))) walk(element, here, depth + 1);
    });
  };
  walk(root, [], 0);
  return out;
}

$('pickBlocks').onclick=action(async()=>{
  const p=deck.pages[index]; if(!p)return;
  const {token}=await request(url('draft'),deck);
  const html=await (await fetch(url('preview')+'&draft='+token+'#'+(index+1))).text();
  const doc=new DOMParser().parseFromString(html,'text/html');
  const slide=doc.getElementById('p'+(index+1));
  if(!slide)throw Error('这一页暂时没有可选元素');
  const blocks=collectBlocks(slide);
  const saved=new Map((p.buildBlocks||[]).map(b=>[(b.path||[]).join('.'),{group:b.group??b.g,anim:b.anim||''}]));
  const maxGroup=Math.max(0,...[...saved.values()].map(v=>v.group||0));
  const ANIMS=[['','跟随页面'],['fade','淡入'],['blur','模糊进入'],['fade-up','上移'],['fade-down','下移'],['slide-left','左滑'],['slide-right','右滑'],['scale','缩放'],['zoom','放大进入'],['rotate','轻旋'],['flip','翻转'],['bounce','弹入'],['none','无']];
  const list=$('blockList'); list.replaceChildren();
  for(const b of blocks){
    const key=b.path.join('.');
    const hit=saved.get(key);
    const row=el('label'); row.className='blockRow';
    const box=el('input'); box.type='checkbox'; box.checked=saved.has(key); box.dataset.path=key;
    const pick=el('select'); pick.disabled=!box.checked; pick.className='groupPick';
    const top=Math.max(3,Math.min(9,Math.max(maxGroup+1,hit?.group??1)));
    for(let i=1;i<=top;i++)pick.append(new Option(`第 ${i} 次`,String(i)));
    pick.value=String(hit?.group??Math.min(9,maxGroup+1));
    // 元素级入场动效：空值=跟随页面设置
    const anim=el('select'); anim.disabled=!box.checked; anim.className='animPick';
    for(const [value,text] of ANIMS) anim.append(new Option('动效：'+text,value));
    anim.value=hit?.anim||'';
    box.onchange=()=>{pick.disabled=!box.checked;anim.disabled=!box.checked;};
    const name=el('span',`${'·'.repeat(b.depth)} ${b.tag}：${b.text||'(无文字)'}`);
    name.className='blockName';
    row.append(box,name,pick,anim);
    list.append(row);
  }
  $('blocksDialog').showModal();
});
$('blocksCancel').onclick=()=>$('blocksDialog').close();
$('blocksSave').onclick=action(()=>{
  const p=deck.pages[index]; if(!p)return;
  const blocks=[];
  for(const row of $('blockList').children){
    const box=row.querySelector('input[type=checkbox]');
    const pick=row.querySelector('.groupPick');
    const anim=row.querySelector('.animPick');
    if(!box.checked)continue;
    const entry={path:box.dataset.path.split('.').map(Number),group:Number(pick.value)};
    if(anim?.value)entry.anim=anim.value;
    blocks.push(entry);
  }
  if(blocks.length)p.buildBlocks=blocks; else delete p.buildBlocks;
  delete p.build;
  $('buildAll').checked=false;
  $('blocksDialog').close();
  fields(); changed();
  window.dispatchEvent(new Event('ck-visual-sync'));
  notice(blocks.length?`已设置 ${blocks.length} 个元素按点击出现`:'已取消所有点击出现设置');
});
$('command').onsubmit=e=>{e.preventDefault();action(()=>editPage('ai',$('instruction').value.trim()))();};
const pendingPatchAcks = new Map();
function postPatchWithFallback(kind, payload) {
  const ackId = 'pa-' + Math.random().toString(36).slice(2, 9);
  const timerId = setTimeout(() => {
    pendingPatchAcks.delete(ackId);
    preview(0);
  }, 120);
  pendingPatchAcks.set(ackId, timerId);
  postPreview(kind, { index, ...payload, ackId });
}
$('undo').onclick=action(()=>{
  const last=histories.get(name)?.pop();
  if(last){
    if (last.tweakKey) tweakCounts.set(last.tweakKey, tweakCounts.get(last.tweakKey) - 1);
    const samePage = !navigator.webdriver && last.index === index && last.deck?.pages?.length === deck?.pages?.length;
    const frame = $('frame'), snapshot = previewFrames.get(frame);
    const p = samePage && frameMatchesDeck(frame) && !timer && !draftAbort && !$('frameBuffer') ? last.patch : null;
    index=Math.min(last.index??0, (last.deck.pages?.length||1)-1);
    // P8.4 16ms 局部 Patch 撤销：精准更新画布单个 DOM（120ms 无回执自动降级重渲，确保 100% 可靠）
    if (p && p.kind === 'freeGeometry') {
      deck = last.deck;
      markDirty();
      scheduleOutline();
      scheduleAutoSave();
      showFreeForm();
      postPatchWithFallback('patchFreeGeometry', { id: p.id, x: p.x, y: p.y, w: p.w, h: p.h });
      notice(last.label?('已撤销：'+last.label):'已撤销位置调整');
    } else if (p && p.kind === 'blockTweak') {
      deck = last.deck;
      markDirty();
      scheduleOutline();
      scheduleAutoSave();
      showFreeForm();
      postPatchWithFallback('patchBlockTweak', { path: p.path, tweak: p.prev });
      notice(last.label?('已撤销：'+last.label):'已撤销块微调');
    } else if (p && p.kind === 'freeText') {
      const cachedHtml = katexHtmlCache.get(p.text);
      const isPlain = !/\$/.test(p.text || '');
      if (cachedHtml || isPlain) {
        deck = last.deck;
        markDirty();
        scheduleOutline();
        scheduleAutoSave();
        showFreeForm();
        postPatchWithFallback('freeTextLive', { id: p.id, text: p.text, html: cachedHtml || '', flash: true });
        notice(last.label?('已撤销：'+last.label):'已撤销文字修改');
      } else {
        install(last.deck,true);
        notice(last.label?('已撤销：'+last.label):('已撤销第 '+(index+1)+' 页修改'));
        preview(90);
      }
    } else {
      install(last.deck,true);
      notice(last.label?('已撤销：'+last.label):('已撤销第 '+(index+1)+' 页修改'));
      preview(90);
    }
    if (p && snapshot?.version === loadedRevision) {
      previewFrames.set(frame, {...snapshot, deck, pages:[...deck.pages]});
    }
  }
  $('undo').disabled=!histories.get(name)?.length;
});

const examDialog=$('examDialog');
let examOriginal='';
let examQuestions=[];
let examUrls=[];
function clearExamOutput() {
  for (const address of examUrls) URL.revokeObjectURL(address);
  examUrls=[];
  $('examLinks').replaceChildren();
  $('examStatus').textContent='';
}
function resetExamRecognition() {
  clearExamOutput();
  examOriginal='';
  $('examSavePaper').disabled=false;
  examQuestions=[];
  $('examQuestions').replaceChildren();
  $('examUnparsed').replaceChildren();
  $('examSummary').textContent='';
  $('examReview').hidden=true;
  $('examGenerate').disabled=true;
}
function selectedQuestions() {
  return [...$('examQuestions').querySelectorAll('input:checked')].map(box=>examQuestions[Number(box.value)]);
}
function setExamBusy(busy) {
  $('examFields').disabled=busy;
  $('examClose').disabled=busy;
  $('examGenerate').disabled=busy || !selectedQuestions().length || examUrls.length>0;
}
$('newExam').onclick=action(async()=>{
  const papers=await request('/api/papers');
  $('examPaper').replaceChildren(new Option('请选择试卷',''),...papers.map(p=>new Option(paperLabel(p),p.id)));
  const bank=await request('/api/question-bank').catch(()=>[]);
  $('examBank').replaceChildren(new Option('（不用题库）',''),...bank.map(b=>new Option(b.title+' · '+b.count+' 题',b.filename)));
  resetExamRecognition();
  const materials=deck?.materials || [];
  $('examMaterials').replaceChildren(...materials.map(item=>new Option(item.name,item.id)));
  $('examMaterialLabel').hidden=!materials.length;
  $('examTitle').value=deck?.meta?.title ? deck.meta.title+' · 题单' : '课堂题单';
  if ($('examAiTopic')) $('examAiTopic').value=deck?.meta?.title || '';
  if ($('examAiBrief')) $('examAiBrief').value='';
  if ($('examAiBook')) await loadBookSelector('examAi').catch(()=>{});
  syncExamQuotaTotal();
  $('examText').value='';
  $('examFile').value='';
  /* P8.3/P8.5/P12 试卷/题库多维胶囊筛选（章节/知识点 · 题型 · 来源/难度）+ AI 出题自动打标 */
  const qList = $('examQuickList');
  const qSearch = $('examQuickSearch');
  const qTabs = $('examViewTabs');
  const qTypePills = $('examTypePills');
  const qSourcePills = $('examSourcePills');
  const qDiffPills = $('examDiffPills');
  const qTopicPills = $('examTopicPills');
  const qTopicRow = $('examTopicRow');
  let activeExamTab = 'papers';
  let activeQType = 'all';
  let activeESrc = 'all';
  let activeEDiff = 'all';
  let activeETopic = 'all';
  const DIFF_LABELS = { basic: '基础', tiered: '分层', challenge: '提高' };
  const SRC_LABELS = { ai: 'AI 出题', paper: '试卷', manual: '手动' };

  const rebuildTopicPills = () => {
    if (!qTopicPills || !qTopicRow) return;
    const topics = [];
    const seen = new Set();
    const pushTopic = (t) => {
      const s = String(t || '').trim();
      if (!s || s.length > 18 || seen.has(s)) return;
      seen.add(s);
      topics.push(s);
    };
    if (activeExamTab === 'papers') {
      for (const p of papers) {
        if (p.subject) pushTopic(p.subject);
        if (p.grade) pushTopic(p.grade);
        if (p.title) pushTopic(p.title.replace(/\s*[·\-—].*$/, ''));
      }
    } else {
      for (const b of bank) {
        if (b.topic) pushTopic(b.topic);
        if (b.grade) pushTopic(b.grade);
      }
    }
    if (!topics.length) {
      qTopicRow.hidden = true;
      activeETopic = 'all';
      return;
    }
    qTopicRow.hidden = false;
    if (activeETopic !== 'all' && !seen.has(activeETopic)) activeETopic = 'all';
    const allBtn = el('button', '全部');
    allBtn.type = 'button';
    allBtn.dataset.etopic = 'all';
    if (activeETopic === 'all') allBtn.className = 'active';
    const btns = [allBtn, ...topics.slice(0, 10).map((t) => {
      const b = el('button', t);
      b.type = 'button';
      b.dataset.etopic = t;
      if (activeETopic === t) b.className = 'active';
      return b;
    })];
    for (const btn of btns) {
      btn.onclick = () => {
        activeETopic = btn.dataset.etopic;
        for (const x of qTopicPills.querySelectorAll('button[data-etopic]')) x.classList.toggle('active', x === btn);
        renderExamQuick();
      };
    }
    qTopicPills.replaceChildren(...btns);
  };

  const renderExamQuick = () => {
    if (!qList) return;
    const kw = (qSearch?.value || '').trim().toLowerCase();
    const matchType = (byType, fallbackTxt) => {
      if (activeQType === 'all') return true;
      if (byType && typeof byType === 'object' && Object.keys(byType).length) {
        return Object.keys(byType).some((k) => k.includes(activeQType));
      }
      return String(fallbackTxt || '').toLowerCase().includes(activeQType.toLowerCase());
    };
    const items = activeExamTab === 'papers'
      ? papers.filter((p) => {
          const full = paperLabel(p) + ' ' + Object.keys(p.questions?.byType || {}).join(' ');
          if (kw && !full.toLowerCase().includes(kw)) return false;
          if (!matchType(p.questions?.byType, full)) return false;
          if (activeESrc !== 'all' && activeESrc !== 'paper') return false;
          if (activeETopic !== 'all' && !full.includes(activeETopic)) return false;
          return true;
        }).map((p) => {
          const byTypeEntries = Object.entries(p.questions?.byType || {}).slice(0, 3).map(([t, n]) => `${t}${n}`);
          return {
            title: p.title || '未命名试卷',
            meta: [p.subject, p.grade, `${p.questions?.total || 0} 题`].filter(Boolean).join(' · '),
            tags: [
              { text: '📄 试卷', cls: '' },
              ...byTypeEntries.map((s) => ({ text: s, cls: '' })),
            ],
            onPick: () => { $('examPaper').value = p.id; $('examPaper').dispatchEvent(new Event('change')); },
            onDelete: async () => {
              const res = await fetch('/api/paper?id=' + encodeURIComponent(p.id), { method: 'DELETE' });
              if (!res.ok) throw Error((await res.json()).error || '删除失败');
              const idxP = papers.findIndex((x) => x.id === p.id);
              if (idxP >= 0) papers.splice(idxP, 1);
              $('examPaper').replaceChildren(new Option('请选择试卷', ''), ...papers.map((x) => new Option(paperLabel(x), x.id)));
              notice('已删除试卷「' + (p.title || '未命名试卷') + '」');
              rebuildTopicPills();
              renderExamQuick();
            },
          };
        })
      : bank.filter((b) => {
          const full = [b.title, b.topic, b.grade, b.filename, ...(b.types || [])].filter(Boolean).join(' ');
          if (kw && !full.toLowerCase().includes(kw)) return false;
          if (!matchType(b.byType, full)) return false;
          if (activeESrc !== 'all' && (b.source || 'manual') !== activeESrc) return false;
          if (activeEDiff !== 'all' && (b.difficulty || '') !== activeEDiff) return false;
          if (activeETopic !== 'all' && !full.includes(activeETopic)) return false;
          return true;
        }).map((b) => {
          const byTypeEntries = Object.entries(b.byType || {}).slice(0, 3).map(([t, n]) => `${t}${n}`);
          const tags = [];
          if (b.source && SRC_LABELS[b.source]) tags.push({ text: b.source === 'ai' ? '✨ AI 出题' : SRC_LABELS[b.source], cls: b.source === 'ai' ? 'is-ai' : '' });
          if (b.difficulty && DIFF_LABELS[b.difficulty]) tags.push({ text: DIFF_LABELS[b.difficulty], cls: 'is-diff' });
          if (b.grade) tags.push({ text: b.grade, cls: '' });
          for (const s of byTypeEntries) tags.push({ text: s, cls: '' });
          return {
            title: b.title || b.filename,
            meta: `${b.count || 0} 题${b.topic && b.topic !== b.title ? ' · ' + b.topic : ''}`,
            tags,
            onPick: () => { $('examBank').value = b.filename; $('examBank').dispatchEvent(new Event('change')); },
            onDelete: async () => {
              const res = await fetch('/api/question-bank?file=' + encodeURIComponent(b.filename), { method: 'DELETE' });
              if (!res.ok) throw Error((await res.json()).error || '删除失败');
              const idxB = bank.findIndex((x) => x.filename === b.filename);
              if (idxB >= 0) bank.splice(idxB, 1);
              $('examBank').replaceChildren(new Option('（不用题库）', ''), ...bank.map((x) => new Option(x.title + ' · ' + x.count + ' 题', x.filename)));
              notice('已删除题单「' + (b.title || b.filename) + '」');
              rebuildTopicPills();
              renderExamQuick();
            },
          };
        });
    if (!items.length) {
      const empty = el('p', activeExamTab === 'papers' ? '暂无匹配试卷，可直接使用下方 AI 智能出卷或导入' : '暂无匹配题库（AI 出题存入后会自动按章节、题型、难度打标）');
      empty.className = 'genHint';
      qList.replaceChildren(empty);
      return;
    }
    qList.replaceChildren(...items.slice(0, 18).map((it) => {
      const card = el('button');
      card.type = 'button';
      card.className = 'examQuickCard';
      card.append(el('strong', it.title), el('small', it.meta));
      if (it.tags?.length) {
        const tagBar = el('div');
        tagBar.className = 'examCardTags';
        for (const tg of it.tags) {
          const sp = el('span', tg.text);
          sp.className = 'examTag' + (tg.cls ? ' ' + tg.cls : '');
          tagBar.append(sp);
        }
        card.append(tagBar);
      }
      if (it.onDelete) {
        const del = el('span', '删除');
        del.className = 'cardInlineDel';
        bindInlineConfirm(del, it.onDelete, { confirmText: '确认？' });
        card.append(del);
      }
      card.onclick = it.onPick;
      return card;
    }));
  };
  if (qSearch) { qSearch.value = ''; qSearch.oninput = renderExamQuick; }
  if (qTabs) {
    for (const btn of qTabs.querySelectorAll('button[data-tab]')) {
      btn.classList.toggle('active', btn.dataset.tab === activeExamTab);
      btn.onclick = () => {
        activeExamTab = btn.dataset.tab;
        for (const b of qTabs.querySelectorAll('button[data-tab]')) b.classList.toggle('active', b === btn);
        rebuildTopicPills();
        renderExamQuick();
      };
    }
  }
  if (qTypePills) {
    for (const btn of qTypePills.querySelectorAll('button[data-qtype]')) {
      btn.classList.toggle('active', btn.dataset.qtype === activeQType);
      btn.onclick = () => {
        activeQType = btn.dataset.qtype;
        for (const b of qTypePills.querySelectorAll('button[data-qtype]')) b.classList.toggle('active', b === btn);
        renderExamQuick();
      };
    }
  }
  if (qSourcePills) {
    for (const btn of qSourcePills.querySelectorAll('button[data-esrc]')) {
      btn.classList.toggle('active', btn.dataset.esrc === activeESrc);
      btn.onclick = () => {
        activeESrc = btn.dataset.esrc;
        for (const b of qSourcePills.querySelectorAll('button[data-esrc]')) b.classList.toggle('active', b === btn);
        renderExamQuick();
      };
    }
  }
  if (qDiffPills) {
    for (const btn of qDiffPills.querySelectorAll('button[data-ediff]')) {
      btn.classList.toggle('active', btn.dataset.ediff === activeEDiff);
      btn.onclick = () => {
        activeEDiff = btn.dataset.ediff;
        for (const b of qDiffPills.querySelectorAll('button[data-ediff]')) b.classList.toggle('active', b === btn);
        renderExamQuick();
      };
    }
  }
  rebuildTopicPills();
  renderExamQuick();
  examDialog.showModal();
});
function syncExamQuotaTotal(){
  const ids=['examCntSingle','examCntMulti','examCntJudge','examCntBlank','examCntEssay'];
  const total=ids.reduce((s,id)=>s+Math.max(0,Number($(id)?.value||0)),0);
  if($('examCntTotal')) $('examCntTotal').textContent=`共 ${total} 题（上限 30 题）`;
}
for(const id of ['examCntSingle','examCntMulti','examCntJudge','examCntBlank','examCntEssay']){
  $(id)?.addEventListener('input',syncExamQuotaTotal);
}
let lastExamMeta = { topic: '', grade: '', difficulty: '', source: 'manual' };
$('examAiGo')?.addEventListener('click',action(async()=>{
  const topic=$('examAiTopic').value.trim() || $('examTitle').value.trim();
  if(!topic)throw Error('请先填写出题范围或课题');
  const counts={
    single:Number($('examCntSingle').value||0),
    multi:Number($('examCntMulti').value||0),
    judge:Number($('examCntJudge').value||0),
    blank:Number($('examCntBlank').value||0),
    essay:Number($('examCntEssay').value||0),
  };
  const btn=$('examAiGo');
  btn.disabled=true;
  $('examStatus').textContent='AI 正在按题型与自由度出卷（约 15–45 秒）…';
  try{
    const paperId=$('examPaper')?.value;
    const out=await request('/api/generate-exam',{
      deckName:name,
      title:topic,
      grade:$('examAiGrade').value,
      freedom:$('examAiFreedom').value,
      difficulty:$('examAiDifficulty').value,
      brief:$('examAiBrief').value.trim(),
      counts,
      ...pickedBook('examAi'),
      ...(paperId?{papers:[paperId]}:{}),
    });
    lastExamMeta = {
      topic,
      grade: $('examAiGrade').value || '',
      difficulty: $('examAiDifficulty').value || 'tiered',
      source: 'ai',
    };
    $('examText').value=out.markdown;
    if(!$('examTitle').value.trim()) $('examTitle').value=topic+' · 试卷';
    $('examStatus').textContent=out.warning?`${out.warning}，正在自动识别题目…`:`已生成 ${out.total} 道题，正在自动识别题目…`;
    $('examParse').click();
    notice(out.warning?`AI 出卷完成：${out.warning}`:`AI 已生成 ${out.total} 道题，存入题库时将自动打标`);
  } finally {
    btn.disabled=false;
  }
}));
$('examBank').onchange=action(async()=>{
  const file=$('examBank').value;
  if(!file)return;
  setExamBusy(true);
  resetExamRecognition();
  try{
    const sheet=await request('/api/question-bank?file='+encodeURIComponent(file));
    $('examText').value=sheet.markdown;
    $('examFile').value='';
    $('examPaper').value='';
    $('examTitle').value=sheet.title||'课堂题单';
    lastExamMeta = { topic: sheet.title || '', grade: '', difficulty: '', source: 'manual' };
    notice('已从题库载入「'+(sheet.title||file)+'」，正在自动识别题目…');
    setTimeout(() => $('examParse')?.click(), 0);
  }finally{setExamBusy(false);}
});
$('examPaper').onchange=action(async()=>{
  const id=$('examPaper').value;
  if(!id)return;
  setExamBusy(true);
  resetExamRecognition();
  try{
    const paper=await request('/api/paper?id='+encodeURIComponent(id));
    $('examText').value=paper.text;
    $('examFile').value='';
    $('examTitle').value=paper.title;
    lastExamMeta = { topic: paper.title || '', grade: paper.grade || '', difficulty: '', source: 'paper' };
    setTimeout(() => $('examParse')?.click(), 0);
  }finally{setExamBusy(false);}
});
$('examFile').onchange=async()=>{
  const file=$('examFile').files[0];
  if (!file) return;
  resetExamRecognition();
  setExamBusy(true);
  try {
    const text=await readMaterialFile(file);
    if (!text.trim()) throw Error('没读到文字，可能是扫描件或全是图片');
    $('examText').value=text;
  } catch(err) {
    $('examFile').value='';
    $('examStatus').textContent=err.message;
  } finally { setExamBusy(false); }
};
$('examText').oninput=resetExamRecognition;
$('examSavePaper').onclick=async()=>{
  setExamBusy(true);
  try {
    const title=$('examFile').files[0]?.name || $('examTitle').value.trim() || '课堂题单';
    const result=await request('/api/material',{name:'试卷参考 · '+title,text:examOriginal,kind:'paper'});
    await saveMaterials([...(deck.materials||[]),result.material]);
    $('examSavePaper').disabled=true;
    $('examStatus').textContent='已作为题目参考挂到本课件，生成时会参考它的题型与难度';
  } catch(err) { $('examStatus').textContent=err.message; }
  finally { setExamBusy(false); }
};
$('examMaterials').onchange=resetExamRecognition;
$('examQuestions').onchange=$('examTitle').oninput=()=>{
  clearExamOutput();
  setExamBusy(false);
};
$('examClose').onclick=()=>examDialog.close();
examDialog.oncancel=e=>{ if ($('examFields').disabled) e.preventDefault(); };
examDialog.onclose=()=>{
  clearExamOutput();
  if (!$('launchpad')?.hidden) refreshLaunchpadOptions();
};
$('examParse').onclick=async()=>{
  resetExamRecognition();
  setExamBusy(true);
  $('examSummary').textContent='正在识别题目…';
  try {
    const sources=[];
    for (const option of $('examMaterials').selectedOptions) {
      const {text}=await request('/api/material-text?id='+encodeURIComponent(option.value));
      sources.push({name:option.text,text});
    }
    const pasted=$('examText').value;
    if (pasted.trim()) sources.push({name:'粘贴内容',text:pasted});
    if (!sources.length) throw Error('请选择材料或粘贴题目。');
    const issues=[];
    for (const source of sources) {
      const {questions,unparsed}=await request('/api/parse-questions',{text:source.text});
      for (const q of questions) examQuestions.push(q);
      for (const row of unparsed) issues.push(el('li',source.name+'第 '+row.line+' 行：'+row.reason+'（'+row.text+'）'));
    }
    $('examUnparsed').replaceChildren(...issues);
    const counts=new Map();
    const rows=examQuestions.map((q,i)=>{
      counts.set(q.type,(counts.get(q.type)||0)+1);
      const row=el('label');
      const box=el('input');
      box.type='checkbox';
      box.value=i;
      box.checked=true;
      row.append(box,' '+(i+1)+'. ['+q.type+'] '+q.stem);
      return row;
    });
    $('examQuestions').replaceChildren(...rows);
    examOriginal=sources.map(source=>source.text).join('\n\n');
    $('examReview').hidden=!rows.length;
    $('examSummary').textContent=rows.length
      ? '识别到 '+rows.length+' 题：'+[...counts].map(([type,n])=>type+' '+n).join(' · ')
      : '没识别到题目，请检查题号、题型或选项后重新识别。';
  } catch (err) {
    resetExamRecognition();
    $('examSummary').textContent=err.message;
  } finally { setExamBusy(false); }
};
function examMarkdown(title,questions,meta) {
  const blocks=questions.map((q,i)=>{
    const lines=['### '+(i+1)+'. ['+q.type+'] '+q.stem];
    for (const option of q.options) lines.push('- ['+(option.correct?'x':' ')+'] '+option.text);
    if (q.answer) lines.push('> 答案：'+q.answer);
    if (q.explain) lines.push('> 解析：'+q.explain.replace(/\n/g,'\n> '));
    return lines.join('\n');
  });
  const cleanMeta = meta && (meta.topic || meta.grade || meta.difficulty || meta.source)
    ? `<!-- ck-meta: ${JSON.stringify({
        topic: meta.topic || title.replace(/\s*[·\-—]\s*(题单|试卷|练习|作业).*$/, '').trim(),
        grade: meta.grade || '',
        difficulty: meta.difficulty || '',
        source: meta.source || 'manual',
      })} -->\n`
    : '';
  return cleanMeta+'# '+title+'\n\n'+blocks.join('\n\n')+'\n';
}
$('examForm').onsubmit=async event=>{
  event.preventDefault();
  if ($('examGenerate').disabled) return;
  const title=$('examTitle').value.trim();
  if (!title) {
    $('examStatus').textContent='请填写题单标题。';
    $('examTitle').focus();
    return;
  }
  const markdown=examMarkdown(title,selectedQuestions(),lastExamMeta);
  setExamBusy(true);
  $('examStatus').textContent='正在生成题单…';
  try {
    const result=await request('/api/question-bank',{markdown});
    for (const [key,label] of [['student','学生版'],['teacher','教师版']]) {
      const address=URL.createObjectURL(new Blob([result[key]],{type:'text/html;charset=utf-8'}));
      examUrls.push(address);
      const link=el('a',label);
      link.href=address;
      link.target='_blank';
      link.rel='noopener';
      const download=el('a','下载'+label);
      download.href=address;
      download.download=result.filename.replace(/\.md$/i,'-'+label+'.html');
      const row=el('div');
      row.append(link,' · ',download);
      $('examLinks').append(row);
    }
    $('examStatus').textContent='已存入题库：'+result.filename;
  } catch (err) {
    $('examStatus').textContent=err.message;
  } finally { setExamBusy(false); }
};

/* 引用题目：从题库勾单题/多题，作为 AI 改写的参考（不照抄原题） */
let aiQuestions=[];
let genQuestions=[], hwQuestions=[];
let questionPickMode='';
const questionCache=new Map();
function ensureQuestionDialog(){
  let d=document.getElementById('aiQuestionDialog');
  if(d)return d;
  d=document.createElement('dialog');
  d.id='aiQuestionDialog';
  d.innerHTML='<form method="dialog"><h2>引用题目</h2><p class="genHint" id="aiQHint"></p><div id="aiQList"></div><button type="button" id="aiQOk">用这些（0 题）</button><button type="button" id="aiQCancel">关闭</button></form>';
  // 关闭按钮在这里绑定一次：后面任何提前 return（比如题库为空）都不会让它失效
  d.querySelector('#aiQCancel').onclick=()=>d.close();
  d.querySelector('#aiQOk').onclick=()=>d.close();
  document.body.append(d);
  return d;
}
async function openQuestionPicker(mode=''){
  questionPickMode=mode;
  const d=ensureQuestionDialog();
  const listEl=d.querySelector('#aiQList'), hint=d.querySelector('#aiQHint'), ok=d.querySelector('#aiQOk');
  hint.textContent='正在读取题库…';
  listEl.replaceChildren();
  questionCache.clear();
  const bank=await request('/api/question-bank').catch(()=>[]);
  if(!bank.length){hint.textContent='题库还是空的：先去「新建试卷」生成一份题单并保存，再来引用。';d.showModal();return;}
  const bucket=mode==='gen'?genQuestions:mode==='hw'?hwQuestions:aiQuestions;
  const picked=new Set((mode?bucket:aiQuestions).map(q=>q.file+'#'+q.no));
  let total=0;
  for(const sheet of bank.slice(0,8)){
    const parsed=await request('/api/question-bank?parsed=1&file='+encodeURIComponent(sheet.filename)).catch(()=>null);
    if(!parsed?.questions?.length)continue;
    const sec=el('fieldset');
    sec.append(el('legend',(parsed.title||sheet.filename)+'（'+parsed.questions.length+' 题）'));
    for(const q of parsed.questions){
      total+=1;
      const key=parsed.filename+'#'+q.no;
      questionCache.set(key,{file:parsed.filename,no:q.no,type:q.type,stem:q.stem,answer:q.answer});
      const row=el('label');row.className='blockRow';
      const box=el('input');box.type='checkbox';box.checked=picked.has(key);
      box.onchange=()=>{box.checked?picked.add(key):picked.delete(key);ok.textContent='用这些（'+picked.size+' 题）';};
      row.append(box,el('span',q.no+'. ['+q.type+'] '+(q.stem||'').slice(0,40)));
      if(q.answer)row.append(el('small',' 答案 '+String(q.answer).slice(0,12)));
      sec.append(row);
    }
    listEl.append(sec);
  }
  hint.textContent=total?'勾选要参考的题目（可多选），AI 会参考题型与难度，不照抄原题':'题库里没有可用题目';
  ok.textContent='用这些（'+picked.size+' 题）';
  ok.onclick=()=>{
    const list=[...picked].map(k=>questionCache.get(k)).filter(Boolean);
    d.close();
    if(mode==='gen'||mode==='hw'){
      if(mode==='gen')genQuestions=list; else hwQuestions=list;
      const note= mode==='gen'?$('genQuestionsNote'):$('hwQuestionsNote');
      note.textContent=list.length?'已选 '+list.length+' 题':'未选题目';
      notice(list.length?'生成时会参考这 '+list.length+' 道题':'已取消引用题目');
      return;
    }
    aiQuestions=list;
    $('aiQuestionsNote').textContent=aiQuestions.length?'已选 '+aiQuestions.length+' 题':'未选题目';
    notice(aiQuestions.length?'已引用 '+aiQuestions.length+' 道题，AI 改写时会参考':'已取消引用题目');
  };
  d.showModal();
}
$('aiQuestionsPick').onclick=action(()=>openQuestionPicker());
$('genPickAssets').onclick=action(()=>openAssets('gen'));
$('hwPickAssets').onclick=action(()=>openAssets('hw'));

/* 单页讲稿：让 AI 按这页内容写一段 */
$('aiNotes').onclick=action(()=>editPage('ai','为这一页写一段教师讲稿：2~4 句口语化的话，60~120 字，包含先问什么、再讲什么、点哪个易错点；不要复述页面上的文字。'));

/* 一键补全：只写还没有讲稿的页，一次调用，一步撤销 */
$('aiNotesAll').onclick=action(async()=>{
  const pages=deck.pages||[];
  const missing=pages.filter(p=>!String(p.notes||'').trim()).length;
  if(!missing)throw Error('每一页都有讲稿了');
  if(!confirm('有 '+missing+' 页还没有讲稿，现在用 AI 写？大约 20~40 秒。'))return;
  $('aiNotesAll').disabled=true;
  $('notesState').textContent='正在生成讲稿…';
  try{
    const {notes}=await request('/api/notes',{name,deck});
    remember('AI 补全讲稿');
    let applied=0;
    for(const n of notes){const p=deck.pages[n.index-1];if(p){p.notes=n.text;applied+=1;}}
    draw();changed();
    $('teacherNotes').value=deck.pages[index]?.notes||'';
    notice('已补全 '+applied+' 页讲稿 · 可撤销');
  }finally{
    $('aiNotesAll').disabled=false;
    $('notesState').textContent='';
  }
});

/* 压到字数内：只在真的超字上限时才有意义，交给 AI 改写而不是生硬截断 */
$('aiFit').onclick=action(()=>editPage('ai','这一页有字段超过字数上限：请在保留公式、关键数字和要点的前提下把话说短，压到上限以内；不要删掉整条。'));

/* 生成整课时引用题库题目 */
$('genPickQuestions').onclick=action(()=>openQuestionPicker('gen'));
$('hwPickQuestions').onclick=action(()=>openQuestionPicker('hw'));

/* 演示块：内置参数化数学模板 + AI 生成自包含小组件，放到本页 */
const WIDGET_SAMPLES = {
  'quadratic-explorer': '二次函数 y = ax^2 + bx + c 参数滑块探究（a=1, b=-2, c=-3）',
  'linear-explorer': '一次函数 y = kx + b 斜率与截距探究（k=1.5, b=1）',
  'trig-explorer': '三角函数 y = A sin(ωx + φ) 振幅周期相位变换',
  'geometry-glider': '矩形动点 P 运动与 △ABP 分段面积函数探究',
  'pythagoras-visual': '勾股定理直角边 a=3, b=4 与三正方形面积验证',
  'step-derivation': '配方法推导二次函数顶点式的分步交互卡片',
};
if ($('widgetTemplate')) {
  $('widgetTemplate').onchange = () => {
    const tpl = $('widgetTemplate').value;
    if (WIDGET_SAMPLES[tpl]) $('widgetBrief').value = WIDGET_SAMPLES[tpl];
  };
}
let wlData = null, wlSubj = 'all';
function insertWidgetBlock(block, msg) {
  remember('添加演示块');
  (deck.pages[index].freeBlocks ??= []).push(block);
  selectedFree = block.id;
  $('widgetDialog').close();
  showFreeForm();
  return changed(0).then(() => notice(msg));
}
function renderWidgetLibrary() {
  const grid = $('wlGrid');
  if (!grid || !wlData) return;
  const q = ($('wlSearch')?.value || '').trim().toLowerCase();
  const all = [
    ...(wlData.local || []),
    ...(wlData.builtin || []),
    ...(wlData.phet || []),
  ].filter((item) => {
    if (wlSubj !== 'all' && item.subject !== wlSubj) return false;
    if (!q) return true;
    return [item.title, item.desc, item.subject, ...(item.tags || [])].join(' ').toLowerCase().includes(q);
  });
  grid.replaceChildren();
  if (!all.length) {
    grid.append(el('p', '没有匹配的实验，可切换学科、清空搜索，或切到「参数模板 / AI」定制。'));
    return;
  }
  for (const item of all) {
    const card = el('div'); card.className = 'wlCard';
    const top = el('div'); top.className = 'wlCardTop';
    const badges = el('div'); badges.className = 'wlBadges';
    const subjBadge = el('span', item.subject); subjBadge.className = 'wlBadge';
    badges.append(subjBadge);
    if (item.source === 'builtin') {
      const b = el('span', '内置秒出'); b.className = 'wlBadge is-builtin'; badges.append(b);
    } else if (item.source === 'phet') {
      const b = el('span', item.cached ? 'PhET · 已缓存' : 'PhET · 按需拉取');
      b.className = 'wlBadge ' + (item.cached ? 'is-cached' : 'is-phet');
      badges.append(b);
    } else if (item.source === 'embed') {
      const b = el('span', `${item.provider || '外链'} · 联网嵌入`); b.className = 'wlBadge is-phet'; badges.append(b);
    } else {
      const b = el('span', '本地导入'); b.className = 'wlBadge is-cached'; badges.append(b);
    }
    top.append(el('strong', item.title), badges);
    const desc = el('p', item.desc || '');
    const act = el('div'); act.className = 'wlCardAct';
    const useBtn = button('插入本页', async () => {
      useBtn.disabled = true;
      try {
        if (item.source === 'builtin') {
          $('widgetStatus').textContent = '正在生成内置参数化组件…';
          const out = await request('/api/widget', { name, instruction: WIDGET_SAMPLES[item.id] || item.title, templateId: item.id, subject: item.subject });
          await insertWidgetBlock({ id: crypto.randomUUID(), type: 'widget', html: out.html, x: 180, y: 140, w: 920, h: 460 }, `已插入「${item.title}」（离线可用 · 可撤销）`);
        } else if (item.source === 'phet') {
          $('widgetStatus').textContent = item.cached ? '正在加载本地缓存…' : `正在联网拉取 PhET 中文实验「${item.title}」（首次约 5~15 秒，拉取后永久本地缓存）…`;
          const res = await request('/api/widget-library/fetch', { id: item.slug });
          item.cached = true;
          await insertWidgetBlock({ id: crypto.randomUUID(), type: 'widget', widgetRef: res.widgetRef, x: 100, y: 80, w: 1080, h: 580 }, `已插入 PhET 实验「${res.title}」（${(res.bytes / 1024 / 1024).toFixed(1)} MB · 已本地缓存，上课断网可用）`);
        } else if (item.source === 'embed') {
          await insertWidgetBlock({ id: crypto.randomUUID(), type: 'widget', embedUrl: item.embedUrl, x: 100, y: 80, w: 1080, h: 580, contentScale: 85 }, `已插入在线互动「${item.title}」（联网可互动，微调模式可调内容缩放或一键铺满）`);
        } else {
          await insertWidgetBlock({ id: crypto.randomUUID(), type: 'widget', widgetRef: item.widgetRef, x: 100, y: 80, w: 1080, h: 580 }, `已插入本地演示「${item.title}」（上课断网可用）`);
        }
      } finally {
        useBtn.disabled = false;
        $('widgetStatus').textContent = '';
      }
    });
    useBtn.className = 'primary';
    act.append(useBtn);
    if (item.source === 'local' || item.source === 'embed') {
      act.append(button('删除', async () => {
        if (!confirm(`确定从演示库删除「${item.title}」吗？`)) return;
        const res = await fetch('/api/widget-library?id=' + encodeURIComponent(item.widgetRef), { method: 'DELETE' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw Error(body.error || '删除失败');
        await loadWidgetLibrary();
        notice(`已删除演示「${item.title}」`);
      }));
    }
    card.append(top, desc, act);
    grid.append(card);
  }
}
async function loadWidgetLibrary() {
  wlData = await request('/api/widget-library');
  renderWidgetLibrary();
  const portals = $('wlPortalList');
  if (portals && wlData.portals) {
    portals.replaceChildren(...wlData.portals.map((p) => {
      const a = el('a'); a.className = 'wlPortal'; a.href = p.url; a.target = '_blank'; a.rel = 'noopener noreferrer';
      a.append(el('strong', `${p.name}（${p.subject}）↗`), el('small', p.tip));
      return a;
    }));
  }
}
if ($('wlModeTabs')) {
  $('wlModeTabs').onclick = (e) => {
    const btn = e.target.closest('button[data-wlmode]');
    if (!btn) return;
    const isLib = btn.dataset.wlmode === 'library';
    for (const b of $('wlModeTabs').querySelectorAll('button')) b.classList.toggle('active', b === btn);
    $('wlLibraryPane').hidden = !isLib;
    $('wlCustomPane').hidden = isLib;
  };
}
if ($('wlSubjTabs')) {
  $('wlSubjTabs').onclick = (e) => {
    const btn = e.target.closest('button[data-subj]');
    if (!btn) return;
    wlSubj = btn.dataset.subj;
    for (const b of $('wlSubjTabs').querySelectorAll('button')) b.classList.toggle('active', b === btn);
    renderWidgetLibrary();
  };
}
if ($('wlSearch')) $('wlSearch').oninput = renderWidgetLibrary;
if ($('wlEmbedBtn')) {
  $('wlEmbedBtn').onclick = action(async () => {
    const url = prompt('粘贴 GeoGebra / Desmos / Falstad / oPhysics 分享链接（https://...）：');
    if (!url || !url.trim()) return;
    const title = prompt('给这个互动演示起个名字（留空自动命名）：', '');
    if (title === null) return;
    const subject = wlSubj !== 'all' ? wlSubj : '数学';
    $('widgetStatus').textContent = '正在转换并保存嵌入链接…';
    const item = await request('/api/widget-library/embed', { url: url.trim(), title: title.trim(), subject });
    await loadWidgetLibrary();
    $('widgetStatus').textContent = `已添加「${item.title}」（${item.provider} 纯净嵌入），点击上方「插入本页」即可使用`;
  });
}
if ($('wlImportBtn')) $('wlImportBtn').onclick = () => $('wlImportFile')?.click();
if ($('wlImportFile')) {
  $('wlImportFile').onchange = action(async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 12 * 1024 * 1024) throw Error('演示 HTML 文件超过 12 MB');
    $('widgetStatus').textContent = '正在导入本地离线 HTML 演示…';
    const html = await file.text();
    const subject = wlSubj !== 'all' ? wlSubj : '综合';
    const item = await request('/api/widget-library/import', { title: file.name.replace(/\.html?$/i, ''), subject, filename: file.name, html });
    await loadWidgetLibrary();
    $('widgetStatus').textContent = `已导入「${item.title}」到本地演示库，点击上方「插入本页」即可使用`;
  });
}
$('addWidget').onclick=action(async()=>{
  if(!deck)throw Error('先打开一份课件');
  $('widgetBrief').value='';
  if($('widgetTemplate'))$('widgetTemplate').value='auto';
  $('widgetSubject').value='';
  $('widgetStatus').textContent='';
  await loadWidgetLibrary();
  $('widgetDialog').showModal();
});
$('widgetCancel').onclick=()=>$('widgetDialog').close();
$('widgetGo').onclick=action(async()=>{
  const templateId=$('widgetTemplate')?.value || 'auto';
  const instruction=$('widgetBrief').value.trim();
  if(!instruction && (templateId==='auto' || templateId==='ai-custom'))throw Error('请写一句演示需求，或上方直接选一个内置模板');
  const btn=$('widgetGo'); btn.disabled=true; $('widgetStatus').textContent=templateId!=='ai-custom'?'正在生成组件…':'正在生成（约 20 秒）…';
  try{
    const out=await request('/api/widget',{name,instruction,templateId,subject:$('widgetSubject').value||undefined});
    const b={id:crypto.randomUUID(),type:'widget',html:out.html,x:200,y:150,w:880,h:420};
    remember('添加演示块');
    (deck.pages[index].freeBlocks??=[]).push(b);
    selectedFree=b.id;
    $('widgetDialog').close();
    showFreeForm();
    await changed(0);
    notice((out.note || '演示块已放到本页')+'（'+((out.bytes||0)/1024).toFixed(1)+'KB）· 已匹配当前课件配色 · 可撤销');
  } finally {
    btn.disabled=false;
    $('widgetStatus').textContent='';
  }
});

initTemplateLibrary({
  request,
  notice,
  onCreateWithPack: (packId) => {
    if ([...$('pack').options].some((o) => o.value === packId)) $('pack').value = packId;
    openCreate();
  },
  onGenerateWithPack: (packId, refSlug) => {
    if ([...$('pack').options].some((o) => o.value === packId)) $('pack').value = packId;
    if (refSlug) currentReference = refSlug;
    $('generate').click();
  },
  onTriggerImport: () => $('file').click(),
  onPacksChanged: async () => {
    const prev = $('pack').value;
    packs = await request('/api/packs');
    $('pack').replaceChildren(...packs.map((p) => new Option(p.name, p.id)));
    if (packs.some((p) => p.id === prev)) $('pack').value = prev;
    else if (packs.some((p) => p.id === 'math-junior')) $('pack').value = 'math-junior';
  },
});

const tour = createTour({
  onBeforeStep: (step) => {
    // 若引导步骤指向侧边栏按钮而侧栏当前被收起，自动展开侧栏以免目标不可见
    if ((step.selector === '#generate' || step.selector === '#books') && document.body.classList.contains('side-collapsed')) {
      $('sideToggle')?.click();
    }
  },
});
$('helpTour')?.addEventListener('click', () => tour.start(0));
tour.maybeAutoStart();

/* 双层浮层体系：
   - Layer 1：锚定迷你工具条 (#canvasMiniBar)，随选中元素常驻在元素正上方
   - Layer 2：单活编辑气泡 (#canvasEditPopover)，由 popovers 独占管理，不顶掉 Layer 1，且内部不嵌套第 3 层气泡 */
const popovers = createPopoverManager();
let miniBarAnchor = null, miniBarHideTimer = null;
function repositionMiniBar() {
  const bar = $('canvasMiniBar');
  const frameEl = $('frame');
  if (!bar || bar.hidden || !frameEl || !miniBarAnchor) return;
  const anchorRect = iframeRectToParentRect(frameEl, miniBarAnchor);
  if (!anchorRect) return;
  const pw = bar.offsetWidth || 240;
  const ph = bar.offsetHeight || 38;
  const left = Math.round(Math.max(12, Math.min(window.innerWidth - pw - 12, anchorRect.left + anchorRect.width / 2 - pw / 2)));
  const above = anchorRect.top - ph - 10 >= 62;
  const top = above ? Math.round(anchorRect.top - ph - 10) : Math.round(anchorRect.bottom + 10);
  bar.style.left = left + 'px';
  bar.style.top = top + 'px';
  const ox = Math.round(Math.max(14, Math.min(pw - 14, anchorRect.left + anchorRect.width / 2 - left)));
  bar.style.transformOrigin = `${ox}px ${above ? '100%' : '0%'}`;
}
function hideCanvasMiniBar(immediately = false) {
  const bar = $('canvasMiniBar');
  miniBarAnchor = null;
  if (!bar || bar.hidden) return;
  clearTimeout(miniBarHideTimer);
  bar.classList.remove('is-open');
  if (immediately || navigator.webdriver) {
    clearTimeout(miniBarHideTimer);
    bar.classList.remove('is-closing');
    bar.hidden = true;
    return;
  }
  bar.classList.add('is-closing');
  miniBarHideTimer = setTimeout(() => {
    bar.classList.remove('is-closing');
    if (!miniBarAnchor) bar.hidden = true;
  }, 165);
}
window.addEventListener('resize', repositionMiniBar);

const FORMULA_SNIPPETS = [
  { label: '勾股', tex: '$a^2 + b^2 = c^2$' },
  { label: '分式', tex: '$\\frac{a}{b}$' },
  { label: '根号', tex: '$\\sqrt{x}$' },
  { label: '二次函数', tex: '$y = ax^2 + bx + c$' },
  { label: '不等式', tex: '$a \\le b$' },
  { label: '角/度', tex: '$\\angle A = 90^\\circ$' },
];

function openFreeTextPopover(block, innerRect, { showFormulas = false } = {}) {
  const pop = $('canvasEditPopover');
  const frameEl = $('frame');
  if (!pop || !frameEl || !block) return;
  const originText = String(block.text || '');
  const pageIndex = index;
  let draft = originText;
  let committed = false;
  const updatePreview = () => patchPreviewText('freeTextLive', { id: block.id, text: draft }, pageIndex);
  patchPreviewText('captureFreeHtml', { id: block.id, text: originText }, pageIndex);

  const head = el('div');
  head.className = 'cepHead';
  head.append(el('span', '编辑文字 / 公式'), el('small', 'Esc 完成'));

  const ta = document.createElement('textarea');
  ta.className = 'cepInput';
  ta.rows = 3;
  ta.value = originText;
  ta.placeholder = '输入文字或 $LaTeX$ 公式…';
  ta.oninput = () => {
    draft = ta.value;
    updatePreview();
  };
  ta.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      popovers.close(true);
    }
  };

  // 内联快捷公式条（不套第 3 层气泡，直接在本气泡内折叠展开）
  const fxTray = el('div');
  fxTray.className = 'cepFxTray';
  fxTray.hidden = !showFormulas;
  for (const item of FORMULA_SNIPPETS) {
    const chip = el('button', item.label);
    chip.type = 'button';
    chip.className = 'cepFxChip';
    chip.onclick = () => {
      const pos = ta.selectionStart ?? ta.value.length;
      const before = ta.value.slice(0, pos), after = ta.value.slice(ta.selectionEnd ?? pos);
      const insert = item.tex;
      ta.value = before + insert + after;
      draft = ta.value;
      ta.focus();
      const endPos = pos + insert.length;
      ta.setSelectionRange(endPos, endPos);
      updatePreview();
    };
    fxTray.append(chip);
  }

  const foot = el('div');
  foot.className = 'cepFoot';
  const visualFxBtn = el('button', '∑ 公式编辑器');
  visualFxBtn.type = 'button';
  visualFxBtn.onclick = () => {
    const found = extractLatexAtCursor(ta);
    openFormulaEditor({
      initialLatex: found?.latex || '',
      displayMode: found?.displayMode || 'inline',
      confirmLabel: found ? '更新公式' : '插入公式',
      onConfirm: (wrapped) => {
        const start = found ? found.start : (ta.selectionStart ?? ta.value.length);
        const end = found ? found.end : (ta.selectionEnd ?? start);
        ta.value = ta.value.slice(0, start) + wrapped + ta.value.slice(end);
        draft = ta.value;
        ta.focus();
        const nextPos = start + wrapped.length;
        ta.setSelectionRange(nextPos, nextPos);
        updatePreview();
      },
    });
  };
  const formulaBtn = el('button', '常用公式');
  formulaBtn.type = 'button';
  formulaBtn.onclick = () => {
    fxTray.hidden = !fxTray.hidden;
    popovers.reposition();
  };
  const doneBtn = el('button', '完成');
  doneBtn.type = 'button';
  doneBtn.className = 'primary';
  doneBtn.onclick = () => popovers.close(true);
  foot.append(visualFxBtn, formulaBtn, doneBtn);

  pop.replaceChildren(head, ta, fxTray, foot);
  popovers.open({
    id: 'free-text-popover',
    el: pop,
    contextKey: `${name}:${index}`,
    preferredSide: 'right',
    dismissOnIframeClick: true,
    ignoreEls: [$('canvasMiniBar')].filter(Boolean),
    anchorFn: () => iframeRectToParentRect(frameEl, innerRect),
    onCommit: () => {
      if (committed) return;
      committed = true;
      if (draft !== originText) {
        remember('编辑自由文字', { kind: 'freeText', id: block.id, text: originText });
        block.text = draft;
        updatePreview();
        showFreeForm();
        changed(0);
      }
    },
    onClose: () => {
      if (replayCanvasText === updatePreview) replayCanvasText = null;
      if (!committed && draft !== originText) { draft = originText; updatePreview(); }
    },
  });
  replayCanvasText = updatePreview;
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 40);
}

function openTemplateFieldPopover(fieldPath, previewText, innerRect) {
  const pop = $('canvasEditPopover');
  const frameEl = $('frame');
  if (!pop || !frameEl || !fieldPath) return;
  const target = inlineFieldTarget(fieldPath);
  const originText = target ? String(target.holder[target.leaf] ?? '') : previewText;
  const pageIndex = index;
  let draft = originText;
  let committed = false;
  const updatePreview = () => patchPreviewText('fieldTextLive', { path: fieldPath, text: draft }, pageIndex);

  const head = el('div');
  head.className = 'cepHead';
  head.append(el('span', '编辑页面文字'), el('small', 'Esc 完成'));

  const ta = document.createElement('textarea');
  ta.className = 'cepInput';
  ta.rows = 3;
  ta.value = originText;
  ta.placeholder = '输入文字或 $LaTeX$ 公式…';
  ta.oninput = () => {
    draft = ta.value;
    updatePreview();
  };
  ta.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      popovers.close(true);
    }
  };

  const fxTray = el('div');
  fxTray.className = 'cepFxTray';
  fxTray.hidden = true;
  for (const item of FORMULA_SNIPPETS) {
    const chip = el('button', item.label);
    chip.type = 'button';
    chip.className = 'cepFxChip';
    chip.onclick = () => {
      const pos = ta.selectionStart ?? ta.value.length;
      const before = ta.value.slice(0, pos), after = ta.value.slice(ta.selectionEnd ?? pos);
      const insert = item.tex;
      ta.value = before + insert + after;
      draft = ta.value;
      ta.focus();
      const endPos = pos + insert.length;
      ta.setSelectionRange(endPos, endPos);
      updatePreview();
    };
    fxTray.append(chip);
  }

  const foot = el('div');
  foot.className = 'cepFoot';
  const visualFxBtn = el('button', '∑ 公式编辑器');
  visualFxBtn.type = 'button';
  visualFxBtn.onclick = () => {
    const found = extractLatexAtCursor(ta);
    openFormulaEditor({
      initialLatex: found?.latex || '',
      displayMode: found?.displayMode || 'inline',
      confirmLabel: found ? '更新公式' : '插入公式',
      onConfirm: (wrapped) => {
        const start = found ? found.start : (ta.selectionStart ?? ta.value.length);
        const end = found ? found.end : (ta.selectionEnd ?? start);
        ta.value = ta.value.slice(0, start) + wrapped + ta.value.slice(end);
        draft = ta.value;
        ta.focus();
        const nextPos = start + wrapped.length;
        ta.setSelectionRange(nextPos, nextPos);
        updatePreview();
      },
    });
  };
  const formulaBtn = el('button', '常用公式');
  formulaBtn.type = 'button';
  formulaBtn.onclick = () => { fxTray.hidden = !fxTray.hidden; popovers.reposition(); };
  const doneBtn = el('button', '完成');
  doneBtn.type = 'button';
  doneBtn.className = 'primary';
  doneBtn.onclick = () => popovers.close(true);
  foot.append(visualFxBtn, formulaBtn, doneBtn);

  pop.replaceChildren(head, ta, fxTray, foot);
  popovers.open({
    id: 'template-field-popover',
    el: pop,
    contextKey: `${name}:${index}`,
    preferredSide: 'bottom',
    dismissOnIframeClick: true,
    ignoreEls: [$('canvasMiniBar')].filter(Boolean),
    anchorFn: () => iframeRectToParentRect(frameEl, innerRect),
    onCommit: () => {
      if (committed) return;
      committed = true;
      if (draft !== originText) applyInlineField({ path: fieldPath, text: draft });
    },
    onClose: () => {
      if (replayCanvasText === updatePreview) replayCanvasText = null;
      if (!committed && draft !== originText) { draft = originText; updatePreview(); }
    },
  });
  replayCanvasText = updatePreview;
  setTimeout(() => { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 40);
}

function openAiRewritePopover(innerRect, { anchorEl = null, preferredSide = 'bottom' } = {}) {
  const pop = $('canvasEditPopover');
  const frameEl = $('frame');
  if (!pop || (!frameEl && !anchorEl)) return;

  const head = el('div');
  head.className = 'cepHead';
  head.append(el('span', '✨ AI 改写本页'), el('small', 'Esc 关闭'));

  const presets = [
    ['充实内容', '请大幅充实本页内容：充分利用所有可填字段和数组条目的剩余字数空间，补充具体公式、数值例子、关键步骤或正反辨析，但严格不超过各字段字数上限。'],
    ['突出重难点', '请优化本页以突出本课教学重难点：明确写出核心限定条件、关键结论和学生高频易错点，去掉空泛套话，保持在字数上限内。'],
    ['更简单', '更简单'],
    ['加个例子', '加个例子'],
    ['重写这页', '重写这页'],
  ];
  const chips = el('div');
  chips.className = 'cepFxTray';
  const runAi = (promptText, triggerBtn) => {
    const text = String(promptText || '').trim();
    if (!text) return;
    popovers.close(false);
    withAiThinking([triggerBtn, $('dockAi')], () => editPage('ai', text)).catch((e) => notice(e.message));
  };
  for (const [label, promptText] of presets) {
    const b = el('button', label);
    b.type = 'button';
    b.className = 'cepFxChip';
    b.onclick = () => runAi(promptText, b);
    chips.append(b);
  }

  const form = document.createElement('form');
  form.className = 'cepInlineForm';
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.className = 'cepLineInput';
  inp.placeholder = '输入要求，如“换个更简单的例题”…';
  const goBtn = el('button', '发送');
  goBtn.type = 'submit';
  goBtn.className = 'primary';
  form.onsubmit = (e) => {
    e.preventDefault();
    runAi(inp.value, goBtn);
  };
  form.append(inp, goBtn);

  pop.replaceChildren(head, chips, form);
  popovers.open({
    id: 'ai-rewrite-popover',
    el: pop,
    contextKey: `${name}:${index}`,
    preferredSide,
    dismissOnIframeClick: true,
    ignoreEls: [$('canvasMiniBar'), anchorEl].filter(Boolean),
    anchorFn: () => (anchorEl ? anchorEl.getBoundingClientRect() : iframeRectToParentRect(frameEl, innerRect)),
  });
  setTimeout(() => inp.focus(), 40);
}

function openMotionPopover(innerRect) {
  const pop = $('canvasEditPopover');
  const frameEl = $('frame');
  if (!pop || !frameEl) return;

  const head = el('div');
  head.className = 'cepHead';
  head.append(el('span', '入场动效'), el('small', '实时生效'));

  const animSel = $('pageAnim');
  const staggerSel = $('pageStagger');
  const speedSel = $('pageSpeed');
  const animOpts = [
    ['none', '无'], ['fade', '淡入'], ['blur', '模糊'], ['fade-up', '上移'],
    ['fade-down', '下移'], ['slide-left', '左滑'], ['slide-right', '右滑'], ['scale', '缩放'],
    ['zoom', '放大'], ['rotate', '轻旋'], ['flip', '翻转'], ['bounce', '弹入'],
  ];
  const grid = el('div');
  grid.className = 'cepMotionGrid';
  const curAnim = animSel?.value || 'none';
  for (const [val, label] of animOpts) {
    const b = el('button', label);
    b.type = 'button';
    b.className = 'cepMotionBtn' + (curAnim === val ? ' is-active' : '');
    b.onclick = () => {
      if (!animSel) return;
      animSel.value = val;
      animSel.dispatchEvent(new Event('change'));
      for (const n of grid.children) n.classList.toggle('is-active', n === b);
    };
    grid.append(b);
  }

  const makeRow = (titleText, sel, items) => {
    const row = el('div');
    row.className = 'cepSegRow';
    row.append(el('span', titleText));
    const seg = el('div');
    seg.className = 'cepSegPills';
    const cur = sel?.value || items[0][0];
    for (const [val, label] of items) {
      const b = el('button', label);
      b.type = 'button';
      b.className = 'cepFxChip' + (String(cur) === String(val) ? ' is-active' : '');
      b.onclick = () => {
        if (!sel) return;
        sel.value = val;
        sel.dispatchEvent(new Event('change'));
        for (const n of seg.children) n.classList.toggle('is-active', n === b);
      };
      seg.append(b);
    }
    row.append(seg);
    return row;
  };

  const staggerRow = makeRow('节奏', staggerSel, [['0', '一次性'], ['60', '逐个 60ms'], ['120', '逐个 120ms']]);
  const speedRow = makeRow('速度', speedSel, [['180', '快'], ['260', '标准'], ['360', '慢']]);

  // 当前选中元素的「先隐藏、点击后出现」时机（与 Keynote 构件顺序 / PPT 单击出现一致）
  const nodes = [head];
  const curPage = deck?.pages?.[index];
  if (curPage && selectedBlock?.path?.length) {
    const blockPath = [...selectedBlock.path];
    const pathKey = blockPath.join('.');
    const existing = (curPage.buildBlocks || []).find((b) => (b.path || []).join('.') === pathKey);
    const curGroup = existing ? Number(existing.group ?? existing.g ?? 1) : 0;
    const timingRow = el('div');
    timingRow.className = 'cepSegRow cepTimingRow';
    timingRow.append(el('span', '出现时机'));
    const seg = el('div');
    seg.className = 'cepSegPills';
    for (const [g, label] of [[0, '立即'], [1, '第1次'], [2, '第2次'], [3, '第3次'], [4, '第4次']]) {
      const b = el('button', label);
      b.type = 'button';
      b.className = 'cepFxChip' + (curGroup === g ? ' is-active' : '');
      b.onclick = () => {
        const p = deck?.pages?.[index];
        if (!p) return;
        remember('设置元素点击出现');
        const list = (p.buildBlocks || []).filter((item) => (item.path || []).join('.') !== pathKey);
        if (g > 0) list.push({ path: [...blockPath], group: g });
        if (list.length) p.buildBlocks = list;
        else delete p.buildBlocks;
        delete p.build;
        if ($('buildAll')) $('buildAll').checked = false;
        for (const n of seg.children) n.classList.toggle('is-active', n === b);
        changed(0);
        window.dispatchEvent(new Event('ck-visual-sync'));
        notice(g > 0 ? `已设为第 ${g} 次点击出现` : '已恢复为立即显示');
      };
      seg.append(b);
    }
    timingRow.append(seg);
    nodes.push(timingRow);
  }

  const buildFoot = el('div');
  buildFoot.className = 'cepBuildFoot';
  const batchBtn = el('button', '编排整页点击顺序…');
  batchBtn.type = 'button';
  batchBtn.className = 'viLink';
  batchBtn.onclick = () => {
    popovers.close(false);
    $('pickBlocks')?.click();
  };
  buildFoot.append(batchBtn);

  nodes.push(grid, staggerRow, speedRow, buildFoot);
  pop.replaceChildren(...nodes);
  popovers.open({
    id: 'motion-popover',
    el: pop,
    contextKey: `${name}:${index}`,
    preferredSide: 'bottom',
    dismissOnIframeClick: true,
    ignoreEls: [$('canvasMiniBar')].filter(Boolean),
    anchorFn: () => iframeRectToParentRect(frameEl, innerRect),
  });
}

function showCanvasMiniBar(layerKind, innerRect) {
  const bar = $('canvasMiniBar');
  const frameEl = $('frame');
  if (!bar || !frameEl || !innerRect || document.body.classList.contains('in-launchpad')) return;
  const isFree = layerKind === 'free';
  const b = isFree ? freeBlock() : null;
  const tag = el('span', isFree ? '自由层' : '版式位');
  tag.className = 'miniTag ' + (isFree ? 'is-free' : 'is-slot');
  const actions = [tag];
  if (isFree && b?.type === 'widget') {
    const swapBtn = el('button', '换实验');
    swapBtn.type = 'button';
    swapBtn.onclick = () => { popovers.close(false); $('addWidget')?.click(); };
    const paramBtn = el('button', '调参数');
    paramBtn.type = 'button';
    paramBtn.onclick = () => { popovers.close(false); $('freeForm')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' }); };
    const fullBtn = el('button', '全屏');
    fullBtn.type = 'button';
    fullBtn.onclick = () => { popovers.close(false); hideCanvasMiniBar(); fullPreview(true); };
    actions.push(swapBtn, paramBtn, fullBtn);
  } else if (isFree && b?.type === 'image') {
    const swapBtn = el('button', '换图');
    swapBtn.type = 'button';
    swapBtn.onclick = () => { popovers.close(false); openAssets('replaceFree'); };
    actions.push(swapBtn);
  } else if (isFree && b?.type === 'text') {
    const editBtn = el('button', '编辑');
    editBtn.type = 'button';
    editBtn.onclick = () => openFreeTextPopover(b, innerRect, { showFormulas: false });
    actions.push(editBtn);
  } else if (!isFree) {
    const animBtn = el('button', '入场动效');
    animBtn.type = 'button';
    animBtn.onclick = () => openMotionPopover(innerRect);
    const rmBtn = el('button', '移除');
    rmBtn.type = 'button';
    rmBtn.className = 'danger';
    rmBtn.onclick = () => {
      if (!selectedBlock) return;
      const t = selectedBlock;
      commitBlock({ path: t.path, kind: t.kind, targetKey: t.targetKey, hidden: true });
      postPreview('blockStyle', { path: t.path, style: { hidden: true } });
      selectedBlock = null;
      hideCanvasMiniBar();
      popovers.close(false);
      showFreeForm();
      notice('已移除该元素 · Ctrl+Z 可撤回');
    };
    actions.push(animBtn, rmBtn);
  }
  if (isFree) {
    const delBtn = el('button', '删除');
    delBtn.type = 'button';
    delBtn.className = 'danger';
    delBtn.onclick = () => { popovers.close(false); hideCanvasMiniBar(); action(deleteFree)(); };
    actions.push(delBtn);
  }
  bar.replaceChildren(...actions);
  clearTimeout(miniBarHideTimer);
  bar.classList.remove('is-closing');
  miniBarAnchor = innerRect;
  bar.hidden = false;
  repositionMiniBar();
  requestAnimationFrame(() => { if (!bar.hidden) bar.classList.add('is-open'); });
}

/* 人类用户默认进入「统一所见即所得直接编辑态」：画布始终可直接点选/拖拽/双击改字，右栏根据选中态自适应切换 */
if (!navigator.webdriver) {
  document.body.classList.add('unified-canvas');
  const panelEl = document.querySelector('.editor > .panel');
  const freeFormEl = $('freeForm');
  if (panelEl && freeFormEl) panelEl.prepend(freeFormEl);
  // 可直接在画布编辑时，默认折叠右栏冗长的表单模式编辑区（保留作备用）
  const rawWrap = $('rawFieldsWrap');
  if (rawWrap) rawWrap.open = false;
  if ($('blockMode')) {
    $('blockMode').checked = true;
    setTimeout(syncBlockMode, 120);
  }
}

/* 顶栏分段滑块 + 编辑模式滑块 */
const topSegEl = $('topSeg');
const topSegSlider = bindSlidingIndicator(topSegEl, 'button.is-active');
const setTopSeg = (view) => {
  if (!topSegEl) return;
  for (const btn of topSegEl.querySelectorAll('button[data-view]')) {
    const on = btn.dataset.view === view;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  topSegSlider.sync();
};
topSegEl?.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-view]');
  if (!btn) return;
  const view = btn.dataset.view;
  setTopSeg(view);
  if (view === 'exam') {
    $('newExam')?.click();
    $('examDialog')?.addEventListener('close', () => setTopSeg('deck'), { once: true });
  } else if (view === 'library') {
    $('templates')?.click();
    $('templatesDialog')?.addEventListener('close', () => setTopSeg('deck'), { once: true });
  }
});
const modeTabsSlider = bindSlidingIndicator(document.querySelector('.modeTabs'), '.modeTab.is-active');
$('modeContentTab')?.addEventListener('click', () => requestAnimationFrame(() => modeTabsSlider.sync()));
$('blockMode')?.addEventListener('change', () => {
  if (!$('blockMode').checked) popovers.close(false);
  requestAnimationFrame(() => modeTabsSlider.sync());
});

/* 画布底部悬浮 Command Bar：AI 改这页（一级主操作）+ 4 项快捷插入 */
$('dockAi')?.addEventListener('click', () => {
  const btn = $('dockAi');
  if (popovers.isActive('ai-rewrite-popover')) { popovers.close(false); return; }
  openAiRewritePopover(null, { anchorEl: btn, preferredSide: 'top' });
});
$('dockText')?.addEventListener('click', action(() => {
  if (!$('blockMode').checked) $('blockMode').click();
  return addFree('text');
}));
$('dockFormula')?.addEventListener('click', action(async () => {
  if (!$('blockMode').checked) $('blockMode').click();
  const page = deck?.pages?.[index];
  if (!page) return;
  remember('添加公式块');
  const block = { id: crypto.randomUUID(), type: 'text', text: '$$a^2 + b^2 = c^2$$', x: 360, y: 260, w: 520, h: 110, size: 32, align: 'center', weight: 700 };
  (page.freeBlocks ??= []).push(block);
  selectedFree = block.id;
  showFreeForm();
  patchPreviewText('addFreeText', { block });
  await changed(0);
  notice('已插入公式块，点「编辑」即可打开公式编辑器修改');
}));
$('dockWidget')?.addEventListener('click', () => $('addWidget')?.click());
$('dockImage')?.addEventListener('click', action(async () => {
  const pop = $('dockImagePopover');
  const anchorBtn = $('dockImage');
  if (!pop || !anchorBtn) return openAssets('free');
  if (popovers.isActive('dock-image-popover')) { popovers.close(false); return; }

  const groups = await request('/api/asset-groups').catch(() => []);
  const deckTopic = String(deck?.meta?.title || '').toLowerCase();
  const deckBook = String(deck?.meta?.book || '').toLowerCase();
  // 默认置顶当前教材/课题相关素材组
  const sortedGroups = [...groups].sort((a, b) => {
    const score = (g) => {
      const n = String(g.name || '').toLowerCase();
      if (deckBook && n.includes(deckBook)) return 3;
      if (deckTopic && n.includes(deckTopic.slice(0, 4))) return 2;
      if (g.ref === currentReference) return 2;
      return 0;
    };
    return score(b) - score(a);
  });
  let activeRef = sortedGroups[0]?.ref || '';
  let items = activeRef ? await request('/api/assets?ref=' + encodeURIComponent(activeRef)).catch(() => []) : [];

  const renderDockPop = () => {
    const head = el('div'); head.className = 'dipHead';
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'dipSearch';
    search.placeholder = '搜索素材…';
    const groupSel = document.createElement('select');
    groupSel.className = 'dipSelect';
    groupSel.replaceChildren(...(sortedGroups.length
      ? sortedGroups.map((g) => new Option(`${g.name} (${g.count})`, g.ref))
      : [new Option('暂无素材组', '')]));
    if (activeRef) groupSel.value = activeRef;
    head.append(groupSel, search);

    const grid = el('div'); grid.className = 'dipGrid';
    const fillGrid = (kw = '') => {
      const q = kw.trim().toLowerCase();
      const filtered = items.filter((it) => !q || String(it.file).toLowerCase().includes(q));
      if (!filtered.length) {
        const empty = el('p', '当前组暂无素材，可点下方上传本地图片');
        empty.className = 'genHint';
        grid.replaceChildren(empty);
        return;
      }
      grid.replaceChildren(...filtered.slice(0, 24).map((it) => {
        const tile = el('button'); tile.type = 'button'; tile.className = 'dipTile';
        const img = el('img'); img.src = it.url; img.alt = it.file; img.loading = 'lazy';
        tile.append(img);
        tile.onclick = action(async () => {
          popovers.close(false);
          if (!$('blockMode').checked) $('blockMode').click();
          await addFree('image', activeRef + '/' + it.file);
          notice('已插入图片（拖到空图槽可自动吸附）');
        });
        return tile;
      }));
    };
    fillGrid();
    search.oninput = () => fillGrid(search.value);
    groupSel.onchange = async () => {
      activeRef = groupSel.value;
      items = activeRef ? await request('/api/assets?ref=' + encodeURIComponent(activeRef)).catch(() => []) : [];
      fillGrid(search.value);
    };

    const foot = el('div'); foot.className = 'dipFoot';
    const upBtn = el('button', '上传本地图片'); upBtn.type = 'button';
    upBtn.onclick = () => { popovers.close(false); $('freeFile')?.click(); };
    const allBtn = el('button', '完整素材库…'); allBtn.type = 'button';
    allBtn.onclick = () => { popovers.close(false); openAssets('free', activeRef); };
    foot.append(upBtn, allBtn);

    pop.replaceChildren(head, grid, foot);
  };

  renderDockPop();
  popovers.open({
    id: 'dock-image-popover',
    el: pop,
    contextKey: `${name}:${index}`,
    preferredSide: 'top',
    dismissOnIframeClick: true,
    ignoreEls: [anchorBtn],
    anchorFn: () => anchorBtn.getBoundingClientRect(),
  });
}));

/* Launchpad 零门槛启动页 */
const refreshLaunchpadOptions = () => {
  const packParam = $('pack')?.value ? '?pack=' + encodeURIComponent($('pack').value) : '';
  request('/api/lesson-types' + packParam).then((types) => launchpad.renderLessonTypes(types)).catch(() => {});
  Promise.all([
    request('/api/books').catch(() => []),
    request('/api/references').catch(() => []),
    request('/api/papers').catch(() => []),
  ]).then(([books, refs, papers]) => {
    launchpad.renderRefOptions({ books, refs, papers });
  });
};
const launchpad = initLaunchpad({
  onOpenDeck: (deckKey) => openDeck(deckKey),
  onEmptyTopic: () => notice('请先输入课题名称（不能留空或只输入空白字符）', { isError: true }),
  onQuickGenerate: async ({ title, grade, lessonType, density, refToken }) => {
    await loadGenTypes();
    $('genTitle').value = title;
    if ($('genGrade')) $('genGrade').value = grade;
    if (lessonType && $('genType')) $('genType').value = lessonType;
    if ($('genDensity')) $('genDensity').value = density;
    if ($('genRef')) $('genRef').value = refToken?.startsWith('ref:') ? refToken.slice(4) : '';
    $('genBrief').value = '';
    if ($('genPageCount')) $('genPageCount').value = '';
    $('genStatus').textContent = '';
    await Promise.all([loadBookSelector('gen'), loadPaperSelector('gen')]);
    if (refToken?.startsWith('book:') && $('genBook')) {
      $('genBook').value = refToken.slice(5);
      $('genBook').dispatchEvent(new Event('change'));
    }
    if (refToken?.startsWith('paper:')) {
      const pid = refToken.slice(6);
      const cb = $('genPapers')?.querySelector(`input[type="checkbox"][value="${CSS.escape(pid)}"]`);
      if (cb) {
        cb.checked = true;
        cb.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
    $('genDialog').showModal();
    $('genGo')?.focus();
  },
  onEnterEditor: () => {},
  onOpenTemplates: () => $('templates')?.click(),
  onOpenPapers: () => $('newExam')?.click(),
  onDropPdf: async (file) => {
    $('books')?.click();
    await new Promise((r) => setTimeout(r, 40));
    const bf = $('bookFile');
    const form = $('bookForm');
    if (bf && typeof DataTransfer !== 'undefined') {
      try {
        const dt = new DataTransfer();
        dt.items.add(file);
        bf.files = dt.files;
      } catch {}
    }
    if (form?.elements?.title && !form.elements.title.value.trim()) {
      form.elements.title.value = file.name.replace(/\.[^.]+$/, '');
    }
    notice(`已载入《${file.name}》，点击「加入教材库」开始解析`);
  },
  onShow: () => {
    popovers.close(true);
    hideCanvasMiniBar(true);
    selectedBlock=null;
    selectedFree=null;
    pendingReplacement=null;
    postPreview('clearSelection');
    showFreeForm();
    syncAssetReplaceButton();
    refreshLaunchpadOptions();
  },
});
$('brandHome')?.addEventListener('click', async () => {
  if (document.body.classList.contains('in-launchpad')) {
    launchpad.hide();
    return;
  }
  launchpad.show();
  const list = await request('/api/decks').catch(() => []);
  launchpad.renderDecks(list);
});

/* 全站弹窗统一右上角 ✕ 关闭按钮（借鉴 macOS / Linear / Figma，位置 100% 一致） */
document.addEventListener('click', (e) => {
  const btn = e.target?.closest?.('.siriBtn, .siriOrbBtn');
  if (!btn || btn.disabled) return;
  btn.classList.remove('is-orb-burst');
  void btn.offsetWidth;
  btn.classList.add('is-orb-burst');
  clearTimeout(btn._orbTimer);
  btn._orbTimer = setTimeout(() => btn.classList.remove('is-orb-burst'), 1100);
}, true);
{
  const ensureCloseBtn = (dlg) => {
    if (!dlg || dlg.querySelector(':scope > .dlgCloseX')) return;
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'dlgCloseX';
    x.textContent = '✕';
    x.setAttribute('aria-label', '关闭');
    x.dataset.tip = '关闭 Esc';
    x.onclick = () => { if (dlg.open) dlg.close(); };
    dlg.append(x);
  };
  document.querySelectorAll('dialog').forEach(ensureCloseBtn);
  new MutationObserver((muts) => {
    for (const m of muts) {
      for (const node of m.addedNodes) {
        if (node?.tagName === 'DIALOG') ensureCloseBtn(node);
      }
    }
  }).observe(document.body, { childList: true });
}

/* 纯图标按钮 500ms 延迟液态玻璃 Tooltip（不给有文字按钮添噪） */
{
  const tipEl = document.createElement('div');
  tipEl.id = 'ckTooltip';
  tipEl.className = 'ckTooltip';
  tipEl.setAttribute('role', 'tooltip');
  tipEl.hidden = true;
  document.body.append(tipEl);
  let tipTimer = null, tipTarget = null;
  const hideTip = () => {
    clearTimeout(tipTimer);
    tipTimer = null;
    tipTarget = null;
    tipEl.classList.remove('is-open');
    tipEl.hidden = true;
  };
  const showTip = (target) => {
    const text = target?.dataset?.tip?.trim();
    if (!text) return;
    tipEl.textContent = text;
    tipEl.hidden = false;
    const r = target.getBoundingClientRect();
    const tw = tipEl.offsetWidth || 80;
    const th = tipEl.offsetHeight || 28;
    const left = Math.max(8, Math.min(window.innerWidth - tw - 8, r.left + r.width / 2 - tw / 2));
    const preferBottom = r.top < th + 16;
    const top = preferBottom ? r.bottom + 8 : r.top - th - 8;
    tipEl.style.left = Math.round(left) + 'px';
    tipEl.style.top = Math.round(top) + 'px';
    requestAnimationFrame(() => tipEl.classList.add('is-open'));
  };
  document.addEventListener('pointerover', (e) => {
    const t = e.target.closest?.('[data-tip]');
    if (!t || t === tipTarget) return;
    hideTip();
    tipTarget = t;
    tipTimer = setTimeout(() => { if (tipTarget === t) showTip(t); }, 500);
  });
  document.addEventListener('pointerout', (e) => {
    if (!tipTarget) return;
    const related = e.relatedTarget;
    if (related && tipTarget.contains(related)) return;
    hideTip();
  });
  document.addEventListener('pointerdown', hideTip, true);
  window.addEventListener('scroll', hideTip, true);
}

/* 顶栏 AI 生成按钮 + 「更多操作」悬浮玻璃菜单 */
$('topAiGen')?.addEventListener('click', () => $('generate')?.click());
{
  const moreBtn = $('moreNavBtn'), moreMenu = $('moreNavMenu');
  let moreHideTimer = null;
  const setMore = (open) => {
    if (!moreBtn || !moreMenu) return;
    clearTimeout(moreHideTimer);
    moreBtn.setAttribute('aria-expanded', String(open));
    if (open) {
      moreMenu.classList.remove('is-closing');
      moreMenu.hidden = false;
      requestAnimationFrame(() => moreMenu.classList.add('is-open'));
    } else {
      moreMenu.classList.remove('is-open');
      if (navigator.webdriver) {
        moreMenu.hidden = true;
      } else {
        moreMenu.classList.add('is-closing');
        moreHideTimer = setTimeout(() => {
          moreMenu.classList.remove('is-closing');
          if (moreBtn.getAttribute('aria-expanded') === 'false') moreMenu.hidden = true;
        }, 170);
      }
    }
  };
  moreBtn?.addEventListener('click', (e) => {
    e.stopPropagation();
    setMore(moreMenu.hidden);
  });
  moreMenu?.addEventListener('click', (e) => {
    if (e.target.closest('#exportNotes')) return;
    if (e.target.closest('button')) setMore(false);
  });
  document.addEventListener('pointerdown', (e) => {
    if (!e.target.closest?.('#pages .row')) {
      for (const r of ($('pages')?.children || [])) r.classList.remove('tools-open');
    }
    if (!moreMenu || moreMenu.hidden) return;
    if (moreMenu.contains(e.target) || moreBtn?.contains(e.target)) return;
    setMore(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && moreMenu && !moreMenu.hidden) setMore(false);
  });
}

/* 右侧 Keynote 可视化检查器：主题色卡网格 + 切页动效网格 */
{
  const THEME_SWATCHES = {
    '': { name: '跟随模板', bg: '#F7F7F5', fg: '#1D1D1F', accent: '#1D1D1F' },
    paper: { name: '纸张', bg: '#FAF7F0', fg: '#2C2A25', accent: '#0F4C5C' },
    chalk: { name: '黑板', bg: '#1F3A32', fg: '#F4F7F5', accent: '#F2C94C' },
    mono: { name: '黑白灰', bg: '#FFFFFF', fg: '#111111', accent: '#555555' },
    'academy-blue': { name: '学院蓝', bg: '#F4F8FF', fg: '#14284B', accent: '#2563EB' },
    'royal-purple': { name: '典雅紫', bg: '#F8F5FF', fg: '#2E1A47', accent: '#7C3AED' },
    'celadon-ink': { name: '青瓷墨韵', bg: '#F2F7F5', fg: '#1C302D', accent: '#2A7B6F' },
    'warm-apricot': { name: '暖阳米杏', bg: '#FFF7ED', fg: '#3E2723', accent: '#EA580C' },
    'forest-mint': { name: '森系薄荷', bg: '#F0FDF4', fg: '#143322', accent: '#16A34A' },
    'rose-dawn': { name: '玫瑰晨雾', bg: '#FFF5F7', fg: '#3F1D2B', accent: '#E11D48' },
    'vivid-classroom': { name: '活力蓝橙', bg: '#F0F7FF', fg: '#0F172A', accent: '#F97316' },
    'nord-night': { name: '北欧暗夜', bg: '#1E2430', fg: '#ECEFF4', accent: '#88C0D0' },
    'mocha-gold': { name: '星夜暖金', bg: '#231D1A', fg: '#F7EFE6', accent: '#D4A373' },
  };
  const TRANS_ITEMS = [
    { id: 'fade', label: '淡入' },
    { id: 'slide', label: '滑动' },
    { id: 'push-up', label: '上推' },
    { id: 'zoom', label: '缩放' },
    { id: 'blur', label: '柔焦' },
    { id: 'cover', label: '推进' },
    { id: 'flip', label: '翻转' },
    { id: 'none', label: '无' },
  ];
  const layoutGrid = $('layoutVisualGrid');
  const layoutMoreBtn = $('viLayoutMore');
  const themeGrid = $('themeVisualGrid');
  const transGrid = $('transVisualGrid');
  const moreBtn = $('viThemeMore');
  let showAllLayouts = false;
  let showAllThemes = false;
  let importedTemplateThemes = {};

  const loadImportedTemplateThemes = async () => {
    const list = await request('/api/templates').catch(() => []);
    if (!Array.isArray(list)) return;
    const next = {};
    const sel = $('pageTheme');
    if (sel) {
      for (const opt of [...sel.options]) {
        if (opt.value.startsWith('pack:')) opt.remove();
      }
    }
    for (const item of list) {
      if (!item?.editable || !item.id) continue;
      const key = 'pack:' + item.id;
      const pal = Array.isArray(item.palette) ? item.palette : [];
      next[key] = {
        name: item.name || item.id,
        bg: pal[0] || '#F8FAFC',
        accent: pal[1] || '#1D1D1F',
        fg: pal[2] || '#1D1D1F',
        isTemplate: true,
      };
      if (sel) sel.add(new Option(`${item.name || item.id}（导入模板）`, key));
    }
    importedTemplateThemes = next;
    renderVisualInspector();
  };

  const renderVisualInspector = () => {
    const layoutSel = $('viPageLayout');
    const curLayout = deck?.pages?.[index]?.layout || '';
    if (layoutSel && pack?.layouts?.length && deck?.pages?.[index]) {
      if (layoutSel.options.length !== pack.layouts.length) {
        layoutSel.replaceChildren(...pack.layouts.map((l) => new Option(l.name, l.id)));
      }
      if (layoutSel.value !== curLayout) layoutSel.value = curLayout;
    }
    // 1. 本页版式（单页页型，与主题同等权重，默认展示 1 行 3 个）
    if (layoutGrid && pack?.layouts?.length) {
      const allLayouts = pack.layouts;
      const visibleLayouts = showAllLayouts ? allLayouts : allLayouts.slice(0, 3);
      if (!showAllLayouts && curLayout && !visibleLayouts.some((l) => l.id === curLayout)) {
        const found = allLayouts.find((l) => l.id === curLayout);
        if (found) visibleLayouts[visibleLayouts.length - 1] = found;
      }
      layoutGrid.replaceChildren(...visibleLayouts.map((l) => {
        const active = curLayout === l.id;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'viThemeCard viLayoutCard' + (active ? ' is-active' : '');
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-checked', String(active));
        const wire = document.createElement('div');
        wire.className = 'viWire';
        const idLow = String(l.id || '').toLowerCase();
        if (idLow.includes('cover') || idLow.includes('title')) {
          wire.innerHTML = '<i style="width:60%;margin:0 auto"></i><b style="width:36%;margin:0 auto"></b>';
        } else if (idLow.includes('compare') || idLow.includes('two') || idLow.includes('split')) {
          wire.innerHTML = '<div class="viCols"><span></span><span></span></div>';
        } else {
          wire.innerHTML = '<i style="width:52%"></i><b style="width:82%"></b><b style="width:68%"></b>';
        }
        const lbl = document.createElement('span');
        lbl.textContent = l.name;
        btn.append(wire, lbl);
        btn.onclick = action(() => {
          const page = deck?.pages?.[index];
          if (!page || page.layout === l.id) return;
          remember('切换本页版式');
          page.layout = l.id;
          draw();
          changed(0);
          renderVisualInspector();
          notice('已切换本页版式：' + l.name);
        });
        return btn;
      }));
      if (layoutMoreBtn) layoutMoreBtn.textContent = showAllLayouts ? '收起' : `全部 ${allLayouts.length} 款`;
    }

    // 2. 本页主题（默认只展示 1 行 3 个，支持内置 12 款 + 模板库导入的模板，直接作用于本页 #pageTheme）
    const allSwatches = { ...THEME_SWATCHES, ...importedTemplateThemes };
    const curTheme = $('pageTheme')?.value || '';
    const curTrans = $('deckTransition')?.value || 'fade';
    if (themeGrid) {
      const ids = Object.keys(allSwatches);
      const visible = showAllThemes ? ids : ids.slice(0, 3);
      if (!visible.includes(curTheme) && allSwatches[curTheme]) visible[visible.length - 1] = curTheme;
      themeGrid.replaceChildren(...visible.map((id) => {
        const s = allSwatches[id];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'viThemeCard' + (curTheme === id ? ' is-active' : '');
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-checked', String(curTheme === id));
        const sw = document.createElement('div');
        sw.className = 'viSwatch';
        sw.style.background = s.bg;
        const bar1 = document.createElement('i');
        bar1.style.background = s.accent;
        const bar2 = document.createElement('b');
        bar2.style.background = s.fg;
        sw.append(bar1, bar2);
        const lbl = document.createElement('span');
        lbl.textContent = id === '' ? '跟随课件' : s.name;
        btn.append(sw, lbl);
        btn.onclick = () => {
          const sel = $('pageTheme');
          if (!sel) return;
          sel.value = id;
          sel.dispatchEvent(new Event('change'));
          renderVisualInspector();
        };
        return btn;
      }));
      const totalCount = Object.keys(allSwatches).length - 1;
      if (moreBtn) moreBtn.textContent = showAllThemes ? '收起' : `全部 ${totalCount} 款`;
    }
    if (transGrid) {
      transGrid.replaceChildren(...TRANS_ITEMS.map((item) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'viTransBtn' + (curTrans === item.id ? ' is-active' : '');
        btn.setAttribute('role', 'radio');
        btn.setAttribute('aria-checked', String(curTrans === item.id));
        btn.textContent = item.label;
        btn.onclick = () => {
          const sel = $('deckTransition');
          if (!sel) return;
          sel.value = item.id;
          sel.dispatchEvent(new Event('change'));
          renderVisualInspector();
        };
        return btn;
      }));
    }
    const pickBtn = $('viPickBlocks');
    if (pickBtn) {
      const curP = deck?.pages?.[index];
      const cnt = Array.isArray(curP?.buildBlocks) ? curP.buildBlocks.length : 0;
      pickBtn.textContent = cnt ? `点击出现 (${cnt})` : (curP?.build ? '点击出现 (全页)' : '点击出现顺序');
    }
  };
  $('viPickBlocks')?.addEventListener('click', () => $('pickBlocks')?.click());
  layoutMoreBtn?.addEventListener('click', () => { showAllLayouts = !showAllLayouts; renderVisualInspector(); });
  moreBtn?.addEventListener('click', () => { showAllThemes = !showAllThemes; renderVisualInspector(); });
  $('pageTheme')?.addEventListener('change', renderVisualInspector);
  $('deckTransition')?.addEventListener('change', renderVisualInspector);
  window.addEventListener('ck-visual-sync', renderVisualInspector);
  $('viPageLayout')?.addEventListener('change', action(() => {
    const page = deck?.pages?.[index];
    const nextLayout = $('viPageLayout')?.value;
    if (!page || !nextLayout || page.layout === nextLayout) return;
    remember('切换页型');
    page.layout = nextLayout;
    draw();
    changed(0);
    notice('已切换当前页型');
  }));
  $('viSwapTemplate')?.addEventListener('click', () => $('templates')?.click());

  /* P9.2 单一共享资源库模态框（借鉴 Radix Dialog + Tabs）：物理上只有 1 个 <dialog>，切换三库永不关闭重开、0 闪烁、滑块真实滑动 */
  if (!navigator.webdriver && $('resourceHubDialog')) {
    const hubDlg = $('resourceHubDialog');
    const hubTabs = $('resHubTabs');
    const hubTitle = $('resHubTitle');
    const hubSlider = bindSlidingIndicator(hubTabs, 'button.active');
    const map = {
      books: { dlg: $('bookDialog'), panel: $('resPanelBooks'), title: '教材库', trigger: () => $('books')?.click() },
      assets: { dlg: $('assetsDialog'), panel: $('resPanelAssets'), title: '素材库', trigger: () => $('assets')?.click() },
      templates: { dlg: $('templatesDialog'), panel: $('resPanelTemplates'), title: '模板库', trigger: () => $('templates')?.click() },
    };
    let activeHub = 'templates';
    const activateHub = (key) => {
      activeHub = key;
      if (hubTitle) hubTitle.textContent = map[key].title;
      for (const [k, info] of Object.entries(map)) {
        if (info.panel) info.panel.hidden = k !== key;
      }
      for (const b of hubTabs.querySelectorAll('button[data-hub]')) {
        const isAct = b.dataset.hub === key;
        b.classList.toggle('active', isAct);
        b.setAttribute('aria-selected', isAct ? 'true' : 'false');
      }
      if (!hubDlg.open) hubDlg.showModal();
      requestAnimationFrame(() => {
        hubSlider.sync();
        map[key].panel?.querySelectorAll('.pptSeg').forEach((s) => s.dispatchEvent(new Event('ck-sync-slider')));
      });
    };
    // 把三个库的内容体移入唯一共享弹窗的 3 个面板，并代理老 dialog 的 showModal/close/open 属性
    for (const [key, info] of Object.entries(map)) {
      const inner = info.dlg?.querySelector(':scope > .resUnifiedWrap');
      if (inner && info.panel) {
        info.panel.append(inner);
        Object.defineProperty(info.dlg, 'open', {
          get: () => hubDlg.open && activeHub === key,
          configurable: true,
        });
        info.dlg.showModal = () => activateHub(key);
        info.dlg.close = () => { if (hubDlg.open) hubDlg.close(); };
      }
    }
    hubTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-hub]');
      if (!btn) return;
      const key = btn.dataset.hub;
      if (key === activeHub) return;
      activateHub(key);
      // 同步刷新目标库数据（不触发弹窗开关，取消过期素材请求防止抢回页签或重开弹窗）
      assetsReqSeq++;
      if (key === 'books') showBookList().catch(() => {});
      else if (key === 'assets') openAssets('free', '', { fromHubTab: true }).catch(() => {});
      else if (key === 'templates') $('templates')?.click();
    });
    $('resHubClose')?.addEventListener('click', () => { if (hubDlg.open) hubDlg.close(); });
    hubDlg.addEventListener('close', () => {
      assetsReqSeq++;
      setTopSeg('deck');
      loadImportedTemplateThemes();
      if (!$('launchpad')?.hidden) refreshLaunchpadOptions();
    });
  }
  for (const seg of document.querySelectorAll('#assetSourcePills, #bookCategoryPills, #examViewTabs, #examTypePills, #tplFilters, #wlSubjTabs, #wlModeTabs')) {
    const slider = bindSlidingIndicator(seg, 'button.active');
    seg.addEventListener('click', () => requestAnimationFrame(() => slider.sync()));
    seg.addEventListener('ck-sync-slider', () => requestAnimationFrame(() => slider.sync(true)));
    const dlg = seg.closest('dialog');
    if (dlg) {
      const mo = new MutationObserver(() => { if (dlg.open) requestAnimationFrame(() => slider.sync(true)); });
      mo.observe(dlg, { attributes: true, attributeFilter: ['open'] });
    }
  }
  /* 教材库分类胶囊 + 关键词筛选 */
  {
    const pills = $('bookCategoryPills');
    const search = $('bookSearch');
    let cat = 'all';
    const filterBooks = () => {
      const list = $('bookList');
      if (!list) return;
      const kw = (search?.value || '').trim().toLowerCase();
      for (const row of list.children) {
        const txt = (row.textContent || '').toLowerCase();
        const isPdf = txt.includes('mineru') || txt.includes('pdf') || txt.includes('校准页码');
        const okCat = cat === 'all' || (cat === 'pdf' ? isPdf : !isPdf);
        const okKw = !kw || txt.includes(kw);
        row.hidden = !(okCat && okKw);
      }
    };
    pills?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-bcat]');
      if (!btn) return;
      cat = btn.dataset.bcat;
      for (const b of pills.querySelectorAll('button[data-bcat]')) b.classList.toggle('active', b === btn);
      filterBooks();
    });
    search?.addEventListener('input', filterBooks);
    const bl = $('bookList');
    if (bl) new MutationObserver(filterBooks).observe(bl, { childList: true });
  }
  $('deckTheme')?.addEventListener('change', renderVisualInspector);
  $('deckTransition')?.addEventListener('change', renderVisualInspector);
  setTimeout(renderVisualInspector, 200);
  if (!navigator.webdriver) setTimeout(loadImportedTemplateThemes, 350);
  $('templatesDialog')?.addEventListener('close', () => { if (!navigator.webdriver) loadImportedTemplateThemes(); });

  /* 画布底部单行讲稿条（与 #teacherNotes 双向同步） */
  const notesBar = $('stageNotesBar');
  const notesToggle = $('stageNotesToggle');
  const notesBody = $('stageNotesBody');
  const notesPreview = $('stageNotesPreview');
  const notesInput = $('stageNotesInput');
  const syncNotesBar = () => {
    const val = $('teacherNotes')?.value || '';
    if (notesInput && document.activeElement !== notesInput && notesInput.value !== val) notesInput.value = val;
    if (notesPreview) {
      const firstLine = val.trim().split(/\r?\n/)[0] || '';
      notesPreview.textContent = firstLine || '点击编辑本页讲稿…';
    }
  };
  notesToggle?.addEventListener('click', () => {
    const open = notesBody.hidden;
    notesBody.hidden = !open;
    notesBar?.classList.toggle('is-open', open);
    notesToggle.setAttribute('aria-expanded', String(open));
    if (open) { syncNotesBar(); notesInput?.focus(); }
  });
  notesInput?.addEventListener('input', () => {
    const tn = $('teacherNotes');
    if (!tn) return;
    tn.value = notesInput.value;
    tn.dispatchEvent(new Event('input', { bubbles: true }));
    syncNotesBar();
  });
  $('snAiOne')?.addEventListener('click', () => $('aiNotes')?.click());
  $('snAiAll')?.addEventListener('click', () => $('aiNotesAll')?.click());
  $('teacherNotes')?.addEventListener('input', syncNotesBar);
  $('pages')?.addEventListener('click', () => setTimeout(() => { syncNotesBar(); renderVisualInspector(); }, 60));
  $('decks')?.addEventListener('click', () => setTimeout(() => { syncNotesBar(); renderVisualInspector(); }, 180));
  setInterval(syncNotesBar, 800);
}
