/**
 * 微调模式右侧「PPT 轻量属性栏」与块级属性合并纯函数模块
 *
 * 借鉴 PPTist (MIT) 与 Excalidraw (MIT)：
 * - 选中模板块或自由块时，在右侧上下文属性栏提供字号、颜色色卡、对齐、图层叠放次序、隐藏与一键恢复。
 * - 所有块级属性变更同时支持即时预览样式下发（不白闪重载 iframe）与一步撤销。
 */

export const SWATCH_COLORS = [
  { hex: '#1e293b', name: '深墨' },
  { hex: '#17574e', name: '松绿' },
  { hex: '#941e7e', name: '师大紫' },
  { hex: '#2563eb', name: '群青' },
  { hex: '#dc2626', name: '强调红' },
  { hex: '#d97706', name: '琥珀橙' },
  { hex: '#ffffff', name: '纯白' },
];

export const FONT_OPTIONS = [
  { id: '', name: '跟随课件默认' },
  { id: 'yahei', name: '微软雅黑（无衬线）' },
  { id: 'song', name: '宋体（衬线）' },
  { id: 'hei', name: '黑体（醒目）' },
  { id: 'kai', name: '楷体（手写/板书）' },
  { id: 'fangsong', name: '仿宋（公文/讲义）' },
  { id: 'mono', name: '等宽字体（公式/代码）' },
];

const CUSTOM_COLORS_KEY = 'ck_custom_colors_v1';

export function loadCustomColors() {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_COLORS_KEY) || '[]');
    if (Array.isArray(raw)) return raw.filter((c) => typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 12);
  } catch {}
  return [];
}

function saveCustomColors(list) {
  try { localStorage.setItem(CUSTOM_COLORS_KEY, JSON.stringify(list.slice(0, 12))); } catch {}
}

let colorfulLoaded = null;
function ensureVanillaColorful() {
  if (!colorfulLoaded) {
    colorfulLoaded = import('/vendor/vanilla-colorful/hex-color-picker.js').catch((err) => {
      colorfulLoaded = null;
      throw err;
    });
  }
  return colorfulLoaded;
}

let colorPopEl = null;
let colorPopCleanup = null;

function closeColorPopover() {
  if (colorPopCleanup) { colorPopCleanup(); colorPopCleanup = null; }
  if (colorPopEl) colorPopEl.hidden = true;
}

async function openColorPopover({ anchorEl, initialColor = '#17574e', onLive, onPick, onSaveSwatch, onClose }) {
  closeColorPopover();
  if (!colorPopEl) {
    colorPopEl = document.createElement('div');
    colorPopEl.id = 'ckColorPopover';
    colorPopEl.className = 'ckColorPopover';
    colorPopEl.setAttribute('role', 'dialog');
    colorPopEl.setAttribute('aria-label', '调色盘');
    colorPopEl.hidden = true;
    document.body.append(colorPopEl);
  }
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text !== undefined) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  let curHex = /^#[0-9a-fA-F]{6}$/.test(initialColor) ? initialColor.toLowerCase() : '#17574e';

  const head = el('div', undefined, 'ckCpHead');
  const dot = el('span', '', 'ckCpDot');
  dot.style.background = curHex;
  const title = el('strong', '调色盘');
  const closeX = el('button', '✕', 'ckCpClose');
  closeX.type = 'button';
  closeX.setAttribute('aria-label', '关闭调色盘');
  closeX.onclick = closeColorPopover;
  head.append(dot, title, closeX);

  const pickerHost = el('div', undefined, 'ckCpHost');
  const row = el('div', undefined, 'ckCpRow');
  const hexInput = el('input', undefined, 'pptHexInput');
  hexInput.type = 'text';
  hexInput.maxLength = 7;
  hexInput.value = curHex;
  hexInput.ariaLabel = '十六进制颜色值';

  const saveBtn = el('button', '＋ 存入色板', 'pptSaveColorBtn');
  saveBtn.type = 'button';
  const doneBtn = el('button', '完成', 'ckCpDone');
  doneBtn.type = 'button';
  doneBtn.onclick = () => {
    onPick?.(curHex);
    closeColorPopover();
  };
  row.append(hexInput, saveBtn, doneBtn);

  const savedWrap = el('div', undefined, 'ckCpSaved');
  const renderSavedStrip = () => {
    const list = loadCustomColors();
    savedWrap.hidden = !list.length;
    savedWrap.replaceChildren();
    if (!list.length) return;
    savedWrap.append(el('span', '已存常用色', 'ckCpSavedLbl'));
    const chips = el('div', undefined, 'ckCpSavedList');
    for (const hex of list) {
      const chip = el('span', undefined, 'ckCpSavedChip');
      const sw = el('button', '', 'ckCpSavedDot');
      sw.type = 'button';
      sw.style.background = hex;
      sw.title = '使用 ' + hex;
      sw.onclick = () => {
        curHex = hex.toLowerCase();
        dot.style.background = curHex;
        hexInput.value = curHex;
        if (pickerEl) pickerEl.color = curHex;
        onPick?.(curHex);
      };
      const del = el('button', '×', 'ckCpSavedDel');
      del.type = 'button';
      del.title = '删除常用色 ' + hex;
      del.setAttribute('aria-label', '删除常用色 ' + hex);
      del.onclick = (e) => {
        e.stopPropagation();
        const next = loadCustomColors().filter((c) => c.toLowerCase() !== hex.toLowerCase());
        saveCustomColors(next);
        renderSavedStrip();
        onSaveSwatch?.(curHex);
      };
      chip.append(sw, del);
      chips.append(chip);
    }
    savedWrap.append(chips);
  };
  renderSavedStrip();

  colorPopEl.replaceChildren(head, pickerHost, row, savedWrap);
  colorPopEl.hidden = false;

  // 定位在触发色卡按钮左侧/下方，绝不超出视口
  const place = () => {
    const r = anchorEl?.getBoundingClientRect?.();
    const w = 248, h = 286;
    const vw = window.innerWidth, vh = window.innerHeight;
    let left = r ? r.left - w - 10 : Math.round((vw - w) / 2);
    if (left < 12) left = r ? Math.min(vw - w - 12, r.right + 10) : 12;
    let top = r ? r.top - 40 : Math.round((vh - h) / 2);
    top = Math.max(12, Math.min(vh - h - 12, top));
    colorPopEl.style.left = Math.round(left) + 'px';
    colorPopEl.style.top = Math.round(top) + 'px';
  };
  place();

  let pickerEl = null;
  try {
    await ensureVanillaColorful();
    pickerEl = document.createElement('hex-color-picker');
    pickerEl.color = curHex;
    pickerEl.addEventListener('color-changed', (ev) => {
      const next = String(ev.detail?.value || '').toLowerCase();
      if (!/^#[0-9a-f]{6}$/.test(next) || next === curHex) return;
      curHex = next;
      dot.style.background = curHex;
      hexInput.value = curHex;
      onLive ? onLive(curHex) : onPick?.(curHex);
    });
    pickerHost.replaceChildren(pickerEl);
  } catch {
    const fallback = el('input', undefined, 'pptColorInput');
    fallback.type = 'color';
    fallback.value = curHex;
    fallback.oninput = () => {
      curHex = fallback.value.toLowerCase();
      dot.style.background = curHex;
      hexInput.value = curHex;
      onLive ? onLive(curHex) : onPick?.(curHex);
    };
    pickerHost.replaceChildren(fallback);
  }

  hexInput.onchange = () => {
    const v = hexInput.value.trim();
    const full = (v.startsWith('#') ? v : '#' + v).toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(full)) {
      curHex = full;
      dot.style.background = curHex;
      hexInput.value = curHex;
      if (pickerEl) pickerEl.color = curHex;
      onPick?.(curHex);
    }
  };
  saveBtn.onclick = () => {
    const list = loadCustomColors();
    const presets = new Set(SWATCH_COLORS.map((s) => s.hex.toLowerCase()));
    if (!presets.has(curHex) && !list.some((c) => c.toLowerCase() === curHex)) {
      list.push(curHex);
      saveCustomColors(list);
    }
    renderSavedStrip();
    onSaveSwatch?.(curHex);
    onPick?.(curHex);
    saveBtn.textContent = '✓ 已存入';
    setTimeout(() => { saveBtn.textContent = '＋ 存入色板'; }, 1200);
  };

  const onDown = (e) => {
    if (!colorPopEl.contains(e.target) && e.target !== anchorEl) closeColorPopover();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.stopPropagation(); closeColorPopover(); }
  };
  setTimeout(() => {
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('keydown', onKey, true);
  }, 0);
  colorPopCleanup = () => {
    document.removeEventListener('pointerdown', onDown, true);
    window.removeEventListener('keydown', onKey, true);
    onClose?.();
  };
}

/**
 * 渲染通用文字颜色色板（预设色卡 + 用户自定义收藏色 + 独立液态玻璃调色盘浮层）。
 */
export function renderColorPalette(container, { currentColor = '', onPick, onLive, onClose } = {}) {
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };
  const colorSec = el('div', undefined, 'pptGroup');
  colorSec.append(el('span', '文字颜色', 'pptLabel'));

  const swatches = el('div', undefined, 'pptSwatches');
  const norm = (c) => String(c || '').trim().toLowerCase();
  const curHex = /^#[0-9a-f]{6}$/.test(norm(currentColor)) ? norm(currentColor) : '#17574e';

  const renderSwatches = () => {
    swatches.replaceChildren();
    const customList = loadCustomColors();
    const all = [
      ...SWATCH_COLORS.map((s) => ({ hex: s.hex.toLowerCase(), name: s.name, custom: false })),
      ...customList.map((hex) => ({ hex: hex.toLowerCase(), name: `常用色 ${hex}（右键移除）`, custom: true })),
    ];
    for (const s of all) {
      const b = el('button', '', 'pptSwatch' + (norm(currentColor) === s.hex ? ' active' : '') + (s.custom ? ' is-custom' : ''));
      b.type = 'button';
      b.style.background = s.hex;
      b.title = s.name;
      b.onclick = () => {
        currentColor = s.hex;
        onPick?.(s.hex);
      };
      if (s.custom) {
        const wrap = el('span', undefined, 'pptSwatchWrap');
        const removeCustom = (e) => {
          e.preventDefault();
          e.stopPropagation();
          const next = loadCustomColors().filter((c) => c.toLowerCase() !== s.hex);
          saveCustomColors(next);
          renderSwatches();
        };
        b.oncontextmenu = removeCustom;
        const delX = el('button', '×', 'pptSwatchDel');
        delX.type = 'button';
        delX.title = '删除常用色 ' + s.hex;
        delX.setAttribute('aria-label', '删除常用色 ' + s.hex);
        delX.onclick = removeCustom;
        wrap.append(b, delX);
        swatches.append(wrap);
      } else {
        swatches.append(b);
      }
    }
    const paletteToggle = el('button', '+', 'pptSwatch pptSwatchAdd');
    paletteToggle.type = 'button';
    paletteToggle.title = '打开调色盘并添加常用色';
    paletteToggle.onclick = () => {
      openColorPopover({
        anchorEl: paletteToggle,
        initialColor: curHex,
        onLive,
        onPick,
        onClose,
        onSaveSwatch: (hex) => {
          currentColor = hex;
          renderSwatches();
        },
      });
    };
    swatches.append(paletteToggle);
  };

  renderSwatches();
  colorSec.append(swatches);
  container.append(colorSec);
}

export function tweakHasEffect(t) {
  if (!t || typeof t !== 'object') return false;
  return Boolean(
    t.dx || t.dy || t.widthStep || t.widthPx || t.heightPx || t.hidden ||
    t.fontSize !== undefined || (typeof t.fontFamily === 'string' && t.fontFamily) ||
    (typeof t.color === 'string' && t.color) ||
    (typeof t.align === 'string' && t.align) || (Number.isSafeInteger(t.zIndex) && t.zIndex !== 0)
  );
}

/**
 * 合并同一 DOM 路径上的新旧微调记录（保证拖拽位移时不会把之前调好的字号/颜色/图层冲掉）。
 */
export function mergeBlockTweak(existingList = [], incoming) {
  if (!incoming || !Array.isArray(incoming.path)) return existingList;
  const pathKey = incoming.path.join('.');
  const prev = (existingList || []).find((b) => Array.isArray(b.path) && b.path.join('.') === pathKey);
  const rest = (existingList || []).filter((b) => !Array.isArray(b.path) || b.path.join('.') !== pathKey);

  const merged = {
    ...(prev || {}),
    ...incoming,
    path: [...incoming.path],
  };

  // 清理恢复为默认值的可选属性，保持 deck.json 干净
  if (!merged.widthPx) delete merged.widthPx;
  if (!merged.heightPx) delete merged.heightPx;
  if (!merged.targetKey) delete merged.targetKey;
  if (!merged.hidden) delete merged.hidden;
  if (merged.fontSize === undefined || merged.fontSize === null || merged.fontSize === '') delete merged.fontSize;
  if (!merged.fontFamily) delete merged.fontFamily;
  if (!merged.color) delete merged.color;
  if (!merged.align) delete merged.align;
  if (!merged.zIndex) delete merged.zIndex;
  merged.dx = merged.dx || 0;
  merged.dy = merged.dy || 0;
  merged.widthStep = merged.widthStep || 0;

  if (tweakHasEffect(merged)) rest.push(merged);
  return rest;
}

export function findBlockTweak(page, pathArr) {
  if (!page?.blockTweaks || !Array.isArray(pathArr)) return null;
  const key = pathArr.join('.');
  return page.blockTweaks.find((b) => Array.isArray(b.path) && b.path.join('.') === key) || null;
}

export function hiddenBlocksOf(page) {
  return (page?.blockTweaks || []).filter((b) => b?.hidden);
}

const KIND_LABELS = {
  heading: '标题块',
  paragraph: '正文段落',
  'list-item': '列表条目',
  card: '要点卡片',
  'note-item': '讲解条目',
  figure: '图示容器',
  'cmp-col': '对比分栏',
  aim: '目标条目',
  task: '作业条目',
  table: '表格',
  formula: '数学公式框',
  image: '独立图片',
};

/**
 * 在 #freeForm 容器中渲染选中模板块的 PPT 轻量属性面板（字号 / 颜色 / 对齐 / 图层 / 隐藏 + 已隐藏恢复列表）。
 */
export function renderTemplateBlockInspector(container, { target, page, onPatch, onUnhide, onReset, onReplaceImage, onColorClose }) {
  const el = (tag, text, cls) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (cls) node.className = cls;
    return node;
  };

  container.replaceChildren();
  const saved = findBlockTweak(page, target.path) || {};

  const head = el('div', undefined, 'pptHead');
  head.append(
    el('strong', KIND_LABELS[target.kind] || '页面元素'),
    el('small', `路径 #${target.path.join('.')}`)
  );
  container.append(head);

  const isPureMedia = target.kind === 'image' || target.kind === 'figure';

  // 1. 字号调节（数值 + 快捷 A- / A+）
  if (!isPureMedia) {
    const sizeSec = el('div', undefined, 'pptGroup');
    sizeSec.append(el('span', '字号 (px)', 'pptLabel'));
    const sizeRow = el('div', undefined, 'pptInline');
    const curSize = Number.isFinite(saved.fontSize) ? saved.fontSize : (Math.round(target.fontSize) || 22);
    const sizeInput = el('input');
    sizeInput.type = 'number';
    sizeInput.min = '12';
    sizeInput.max = '120';
    sizeInput.value = String(curSize);
    sizeInput.ariaLabel = '元素字号';
    const applySize = (val) => {
      const clamped = Math.max(12, Math.min(120, Math.round(val)));
      sizeInput.value = String(clamped);
      onPatch({ fontSize: clamped }, '调整块字号');
    };
    const btnDec = el('button', 'A-'); btnDec.type = 'button';
    btnDec.onclick = () => applySize((Number(sizeInput.value) || curSize) - 2);
    const btnInc = el('button', 'A+'); btnInc.type = 'button';
    btnInc.onclick = () => applySize((Number(sizeInput.value) || curSize) + 2);
    sizeInput.onchange = () => { if (Number.isFinite(sizeInput.valueAsNumber)) applySize(sizeInput.valueAsNumber); };
    sizeRow.append(btnDec, sizeInput, btnInc);
    sizeSec.append(sizeRow);
    container.append(sizeSec);

    // 1.5 字体切换（中文字体 + 等宽字体，100% 离线可用）
    const fontSec = el('div', undefined, 'pptGroup');
    fontSec.append(el('span', '字体', 'pptLabel'));
    const fontSel = el('select');
    fontSel.ariaLabel = '元素字体';
    for (const f of FONT_OPTIONS) fontSel.append(new Option(f.name, f.id));
    fontSel.value = saved.fontFamily || '';
    fontSel.onchange = () => onPatch({ fontFamily: fontSel.value }, '修改元素字体');
    fontSec.append(fontSel);
    container.append(fontSec);

    // 2. 文字颜色（预设色板 + 自定义收藏色 + 调色盘添加）
    renderColorPalette(container, {
      currentColor: saved.color || '',
      onPick: (hex) => onPatch({ color: hex }, '修改文字颜色'),
      onLive: (hex) => onPatch({ color: hex }, '修改文字颜色', true),
      onClose: onColorClose,
    });

    // 3. 对齐方式（左 / 居中 / 右）
    const alignSec = el('div', undefined, 'pptGroup');
    alignSec.append(el('span', '对齐方式', 'pptLabel'));
    const alignRow = el('div', undefined, 'pptSeg');
    const curAlign = saved.align || target.align || 'left';
    for (const [val, label] of [['left', '居左'], ['center', '居中'], ['right', '居右']]) {
      const b = el('button', label);
      b.type = 'button';
      if (curAlign === val) b.classList.add('active');
      b.onclick = () => onPatch({ align: val }, '修改对齐方式');
      alignRow.append(b);
    }
    alignSec.append(alignRow);
    container.append(alignSec);
  }

  // 4. 图层叠放次序（上移 / 下移 / 置顶 / 置底）
  const layerSec = el('div', undefined, 'pptGroup');
  const curZ = Number.isSafeInteger(saved.zIndex) ? saved.zIndex : 0;
  layerSec.append(el('span', `图层顺序（当前 ${curZ >= 0 ? '+' + curZ : curZ}）`, 'pptLabel'));
  const layerRow = el('div', undefined, 'pptSeg');
  for (const [label, nextZ] of [
    ['置顶', 20],
    ['上移', Math.min(50, curZ + 1)],
    ['下移', Math.max(-10, curZ - 1)],
    ['置底', -5],
  ]) {
    const b = el('button', label);
    b.type = 'button';
    b.onclick = () => onPatch({ zIndex: nextZ }, '调整图层顺序');
    layerRow.append(b);
  }
  layerSec.append(layerRow);
  container.append(layerSec);

  // 5. 隐藏与重置操作
  const actSec = el('div', undefined, 'pptActions');
  if (onReplaceImage) {
    const repBtn = el('button', '用素材替换此块');
    repBtn.type = 'button';
    repBtn.onclick = onReplaceImage;
    actSec.append(repBtn);
  }
  const hideBtn = el('button', '隐藏本元素');
  hideBtn.type = 'button';
  hideBtn.onclick = () => onPatch({ hidden: true }, '隐藏元素');
  const resetBtn = el('button', '↺ 恢复默认样式');
  resetBtn.type = 'button';
  resetBtn.onclick = () => onReset?.();
  actSec.append(hideBtn, resetBtn);
  container.append(actSec);

  // 6. 若当前页有已隐藏元素，底部列出「一键恢复显示」
  const hiddenList = hiddenBlocksOf(page);
  if (hiddenList.length) {
    const hiddenSec = el('div', undefined, 'pptGroup pptHiddenBox');
    hiddenSec.append(el('span', `本页已隐藏 (${hiddenList.length})`, 'pptLabel'));
    for (const h of hiddenList) {
      const row = el('div', undefined, 'pptHiddenRow');
      row.append(
        el('small', `${KIND_LABELS[h.kind] || h.kind} #${h.path.join('.')}`),
        (() => {
          const b = el('button', '显示');
          b.type = 'button';
          b.onclick = () => onUnhide?.(h.path);
          return b;
        })()
      );
      hiddenSec.append(row);
    }
    container.append(hiddenSec);
  }
}
