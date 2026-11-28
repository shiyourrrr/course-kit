// 离线可视化数学公式编辑器（基于 MathLive <math-field> Web Component）
// 仅在首次打开公式编辑器时按需加载 /vendor/mathlive/mathlive.min.mjs，不影响首屏速度；
// 导出课件仍使用离线 KaTeX，体积 0 增加。

let mathlivePromise = null;

async function ensureMathLive() {
  if (!mathlivePromise) {
    mathlivePromise = (async () => {
      if (!document.getElementById('ckMathLiveFontsCss')) {
        const link = document.createElement('link');
        link.id = 'ckMathLiveFontsCss';
        link.rel = 'stylesheet';
        link.href = '/vendor/mathlive/mathlive-fonts.css';
        document.head.append(link);
      }
      const mod = await import('/vendor/mathlive/mathlive.min.mjs');
      const MFE = mod.MathfieldElement || window.MathfieldElement;
      if (MFE) {
        MFE.fontsDirectory = '/vendor/mathlive/fonts';
        MFE.soundsDirectory = null;
      }
      return mod;
    })().catch((err) => {
      mathlivePromise = null;
      throw err;
    });
  }
  return mathlivePromise;
}

const SYMBOL_GROUPS = [
  {
    id: 'common',
    name: '常用',
    items: [
      { label: '分式', sub: 'a/b', tex: '\\frac{#0}{#?}' },
      { label: '平方', sub: 'x²', tex: '#0^{2}' },
      { label: '次幂', sub: 'xⁿ', tex: '#0^{#?}' },
      { label: '下标', sub: 'aₙ', tex: '#0_{#?}' },
      { label: '根号', sub: '√x', tex: '\\sqrt{#0}' },
      { label: 'n次根', sub: 'ⁿ√x', tex: '\\sqrt[#?]{#0}' },
      { label: '正负', sub: '±', tex: '\\pm ' },
      { label: '乘号', sub: '×', tex: '\\times ' },
      { label: '除号', sub: '÷', tex: '\\div ' },
      { label: '点乘', sub: '·', tex: '\\cdot ' },
      { label: '绝对值', sub: '|x|', tex: '\\left|#0\\right|' },
      { label: '括号', sub: '( )', tex: '\\left(#0\\right)' },
    ],
  },
  {
    id: 'algebra',
    name: '代数 / 方程',
    items: [
      { label: '方程组', sub: '{', tex: '\\begin{cases} #0 \\\\ #? \\end{cases}' },
      { label: '求和', sub: 'Σ', tex: '\\sum_{#?=1}^{#?}{#0}' },
      { label: '极限', sub: 'lim', tex: '\\lim_{x \\to #?}{#0}' },
      { label: '积分', sub: '∫', tex: '\\int_{#?}^{#?}{#0}\\,dx' },
      { label: '对数', sub: 'log', tex: '\\log_{#?}{#0}' },
      { label: '自然对数', sub: 'ln', tex: '\\ln{#0}' },
      { label: '二次公式', sub: 'ax²+bx+c', tex: 'y = ax^2 + bx + c' },
      { label: '求根公式', sub: 'x=', tex: 'x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}' },
      { label: '勾股定理', sub: 'a²+b²=c²', tex: 'a^2 + b^2 = c^2' },
    ],
  },
  {
    id: 'geometry',
    name: '几何 / 三角',
    items: [
      { label: '角', sub: '∠', tex: '\\angle ' },
      { label: '三角形', sub: '△', tex: '\\triangle ' },
      { label: '度数', sub: '°', tex: '^\\circ' },
      { label: '垂直', sub: '⊥', tex: '\\perp ' },
      { label: '平行', sub: '∥', tex: '\\parallel ' },
      { label: '全等', sub: '≌', tex: '\\cong ' },
      { label: '相似', sub: '∽', tex: '\\sim ' },
      { label: '向量', sub: '→', tex: '\\overrightarrow{#0}' },
      { label: 'sin', sub: 'sin', tex: '\\sin{#0}' },
      { label: 'cos', sub: 'cos', tex: '\\cos{#0}' },
      { label: 'tan', sub: 'tan', tex: '\\tan{#0}' },
      { label: '弧度 π', sub: 'π', tex: '\\pi ' },
    ],
  },
  {
    id: 'set',
    name: '不等式 / 集合',
    items: [
      { label: '小于等于', sub: '≤', tex: '\\le ' },
      { label: '大于等于', sub: '≥', tex: '\\ge ' },
      { label: '不等于', sub: '≠', tex: '\\ne ' },
      { label: '约等于', sub: '≈', tex: '\\approx ' },
      { label: '属于', sub: '∈', tex: '\\in ' },
      { label: '不属于', sub: '∉', tex: '\\notin ' },
      { label: '子集', sub: '⊆', tex: '\\subseteq ' },
      { label: '交集', sub: '∩', tex: '\\cap ' },
      { label: '并集', sub: '∪', tex: '\\cup ' },
      { label: '空集', sub: '∅', tex: '\\varnothing ' },
      { label: '无穷大', sub: '∞', tex: '\\infty ' },
      { label: '推出', sub: '⇒', tex: '\\Rightarrow ' },
      { label: '等价', sub: '⇔', tex: '\\Leftrightarrow ' },
      { label: '因为', sub: '∵', tex: '\\because ' },
      { label: '所以', sub: '∴', tex: '\\therefore ' },
    ],
  },
  {
    id: 'greek',
    name: '希腊字母',
    items: [
      { label: 'α', sub: 'alpha', tex: '\\alpha ' },
      { label: 'β', sub: 'beta', tex: '\\beta ' },
      { label: 'γ', sub: 'gamma', tex: '\\gamma ' },
      { label: 'θ', sub: 'theta', tex: '\\theta ' },
      { label: 'Δ', sub: 'Delta', tex: '\\Delta ' },
      { label: 'λ', sub: 'lambda', tex: '\\lambda ' },
      { label: 'μ', sub: 'mu', tex: '\\mu ' },
      { label: 'ω', sub: 'omega', tex: '\\omega ' },
      { label: 'φ', sub: 'phi', tex: '\\varphi ' },
      { label: 'ρ', sub: 'rho', tex: '\\rho ' },
    ],
  },
];

let dialogEl = null;
let backdropEl = null;
let currentCallback = null;

function ensureDialog() {
  if (dialogEl) return dialogEl;
  const bd = document.createElement('div');
  bd.id = 'formulaEditorBackdrop';
  bd.className = 'feBackdrop';
  bd.hidden = true;
  document.body.append(bd);
  backdropEl = bd;

  const dlg = document.createElement('dialog');
  dlg.id = 'formulaEditorDialog';
  dlg.className = 'formulaEditorDialog';
  dlg.setAttribute('aria-label', '可视化公式编辑器');
  dlg.innerHTML = `
    <div class="feWrap">
      <div class="feHead">
        <div>
          <h2>可视化公式编辑器</h2>
          <p class="feSub">直接所见即所得输入：敲 <code>/</code> 出分式、<code>^</code> 上标、<code>_</code> 下标、<code>sqrt</code> 根号，方向键自由切换分子分母</p>
        </div>
      </div>
      <div class="feStage">
        <div id="feMathHost" class="feMathHost"></div>
        <div class="feModeRow">
          <div class="pptSeg feDisplaySeg" role="radiogroup" aria-label="公式显示方式">
            <button type="button" data-fmode="inline" class="active">行内公式 $…$</button>
            <button type="button" data-fmode="block">独立居中 $$…$$</button>
          </div>
          <button type="button" id="feToggleVk" class="feGhostBtn">⌨ 完整数学键盘</button>
          <button type="button" id="feClearBtn" class="feGhostBtn">清空</button>
        </div>
      </div>
      <div class="fePalette">
        <div id="feTabs" class="feTabs" role="tablist"></div>
        <div id="feGrid" class="feGrid"></div>
      </div>
      <details class="feRawWrap">
        <summary>查看 / 直接粘贴 LaTeX 源码</summary>
        <input id="feLatexRaw" type="text" class="feLatexRaw" placeholder="例如：\\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}" autocomplete="off">
      </details>
      <div class="feFoot">
        <button type="button" id="feCancel">取消</button>
        <button type="button" id="feConfirm" class="primary">插入公式</button>
      </div>
    </div>
  `;
  document.body.append(dlg);
  dialogEl = dlg;
  return dlg;
}

/**
 * 打开离线 MathLive 可视化公式编辑器
 * @param {{ initialLatex?: string, displayMode?: 'inline' | 'block', confirmLabel?: string, onConfirm?: (wrapped: string, rawLatex: string, displayMode: 'inline' | 'block') => void }} opts
 */
export async function openFormulaEditor({
  initialLatex = '',
  displayMode = 'inline',
  confirmLabel = '插入公式',
  onConfirm,
} = {}) {
  const dlg = ensureDialog();
  currentCallback = onConfirm || null;

  const host = dlg.querySelector('#feMathHost');
  const rawInput = dlg.querySelector('#feLatexRaw');
  const tabsEl = dlg.querySelector('#feTabs');
  const gridEl = dlg.querySelector('#feGrid');
  const confirmBtn = dlg.querySelector('#feConfirm');
  const cancelBtn = dlg.querySelector('#feCancel');
  const clearBtn = dlg.querySelector('#feClearBtn');
  const vkBtn = dlg.querySelector('#feToggleVk');
  const modeSeg = dlg.querySelector('.feDisplaySeg');

  let activeMode = displayMode === 'block' ? 'block' : 'inline';
  const syncModeUI = () => {
    for (const b of modeSeg.querySelectorAll('button[data-fmode]')) {
      b.classList.toggle('active', b.dataset.fmode === activeMode);
    }
  };
  syncModeUI();
  for (const b of modeSeg.querySelectorAll('button[data-fmode]')) {
    b.onclick = () => {
      activeMode = b.dataset.fmode;
      syncModeUI();
    };
  }
  confirmBtn.textContent = confirmLabel;

  // 渲染分类符号面板
  let activeGroup = SYMBOL_GROUPS[0].id;
  let mf = host.querySelector('math-field');

  const renderGroup = (gid) => {
    activeGroup = gid;
    for (const b of tabsEl.querySelectorAll('button[data-fg]')) {
      b.classList.toggle('active', b.dataset.fg === gid);
    }
    const group = SYMBOL_GROUPS.find((g) => g.id === gid) || SYMBOL_GROUPS[0];
    gridEl.replaceChildren(...group.items.map((item) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'feSymBtn';
      const main = document.createElement('strong');
      main.textContent = item.sub;
      const lbl = document.createElement('span');
      lbl.textContent = item.label;
      btn.append(main, lbl);
      btn.onmousedown = (e) => e.preventDefault(); // 保持 math-field 焦点与光标位置
      btn.onclick = () => {
        const field = host.querySelector('math-field');
        if (field && typeof field.insert === 'function') {
          field.focus();
          field.insert(item.tex, { focus: true, feedback: false });
          if (rawInput) rawInput.value = field.value || '';
        } else if (rawInput) {
          rawInput.value += item.tex.replace(/#0|#\?/g, '');
        }
      };
      return btn;
    }));
  };

  if (!tabsEl.childElementCount) {
    for (const g of SYMBOL_GROUPS) {
      const tb = document.createElement('button');
      tb.type = 'button';
      tb.dataset.fg = g.id;
      tb.textContent = g.name;
      tb.onclick = () => renderGroup(g.id);
      tabsEl.append(tb);
    }
  }
  renderGroup(activeGroup);

  if (backdropEl) backdropEl.hidden = false;
  if (!dlg.open) dlg.show();

  // 按需加载 MathLive
  if (!mf) {
    host.innerHTML = '<div class="feLoading">正在载入可视化公式引擎…</div>';
    try {
      await ensureMathLive();
      mf = document.createElement('math-field');
      mf.className = 'feMathField';
      mf.setAttribute('math-virtual-keyboard-policy', 'manual');
      mf.setAttribute('smart-fence', 'true');
      mf.setAttribute('smart-superscript', 'true');
      host.replaceChildren(mf);
    } catch {
      host.innerHTML = '<div class="feLoading">公式引擎载入失败，可直接在下方粘贴 LaTeX 源码</div>';
    }
  }

  const cleanInit = String(initialLatex || '').trim().replace(/^\$\$?|\$\$?$/g, '').trim();
  if (mf) {
    mf.value = cleanInit;
    mf.oninput = () => {
      if (rawInput) rawInput.value = mf.value || '';
    };
    mf.onkeydown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        confirmBtn.click();
      }
    };
  }
  if (rawInput) {
    rawInput.value = cleanInit;
    rawInput.oninput = () => {
      if (mf) mf.value = rawInput.value;
    };
  }

  clearBtn.onclick = () => {
    if (mf) { mf.value = ''; mf.focus(); }
    if (rawInput) rawInput.value = '';
  };
  vkBtn.onmousedown = (e) => e.preventDefault();
  vkBtn.onclick = () => {
    const vk = window.mathVirtualKeyboard;
    if (!vk) return;
    // 使用非模态 dlg.show() + 自定义遮罩，保持 MathLive 虚拟键盘原生挂载在 document.body（z-index:10050）
    try { vk.container = document.body; } catch {}
    if (vk.visible) {
      vk.hide();
      dlg.classList.remove('is-vk-open');
    } else {
      if (mf) {
        mf.focus({ preventScroll: true });
      }
      dlg.classList.add('is-vk-open');
      vk.show();
      // 展开后再次确保 math-field 持有焦点，避免首次快速点击键盘漏输
      requestAnimationFrame(() => mf?.focus({ preventScroll: true }));
    }
  };

  const onEsc = (e) => {
    if (e.key === 'Escape' && dlg.open) {
      e.preventDefault();
      e.stopImmediatePropagation();
      closeClean();
    }
  };
  const closeClean = () => {
    window.removeEventListener('keydown', onEsc, true);
    try { window.mathVirtualKeyboard?.hide(); } catch {}
    dlg.classList.remove('is-vk-open');
    if (backdropEl) backdropEl.hidden = true;
    if (dlg.open) dlg.close();
  };
  window.addEventListener('keydown', onEsc, true);
  if (backdropEl) backdropEl.onclick = closeClean;
  cancelBtn.onclick = closeClean;
  dlg.onclose = () => {
    window.removeEventListener('keydown', onEsc, true);
    try { window.mathVirtualKeyboard?.hide(); } catch {}
    dlg.classList.remove('is-vk-open');
    if (backdropEl) backdropEl.hidden = true;
  };
  confirmBtn.onclick = () => {
    const latex = String(mf ? mf.value : (rawInput?.value || '')).trim();
    closeClean();
    if (!latex) return;
    const wrapped = activeMode === 'block' ? `$$${latex}$$` : `$${latex}$`;
    currentCallback?.(wrapped, latex, activeMode);
  };

  setTimeout(() => mf?.focus(), 40);
}

/**
 * 检测 textarea 光标附近是否正好处于 $...$ 或 $$...$$ 公式内部，若是则返回该公式区间与源码，方便直接可视化编辑。
 */
export function extractLatexAtCursor(textarea) {
  if (!textarea) return null;
  const text = String(textarea.value || '');
  const pos = textarea.selectionStart ?? text.length;
  const endPos = textarea.selectionEnd ?? pos;
  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const end = m.index + m[0].length;
    if (pos >= start && endPos <= end) {
      return {
        start,
        end,
        displayMode: m[1] !== undefined ? 'block' : 'inline',
        latex: (m[1] ?? m[2] ?? '').trim(),
      };
    }
  }
  return null;
}
