// 零门槛启动页（Launchpad）：Spotlight 指令框 + 轻量参数胶囊 + 最近课件卡片
// 独立覆盖层，不改动底层工作台 DOM 契约；自动化测试环境（navigator.webdriver）下默认不拦截

const SESSION_KEY = 'ck_entered_editor_v1';

export function initLaunchpad({ onOpenDeck, onQuickGenerate, onEmptyTopic, onEnterEditor, onOpenTemplates, onOpenPapers, onDropPdf, onShow }) {
  const root = document.getElementById('launchpad');
  if (!root) return { show: () => {}, hide: () => {}, renderDecks: () => {}, renderLessonTypes: () => {}, renderRefOptions: () => {}, maybeShow: () => false };

  const form = document.getElementById('lpForm');
  const input = document.getElementById('lpTopic');
  const gradeSel = document.getElementById('lpGrade');
  const lessonTypeSel = document.getElementById('lpLessonType');
  const densitySel = document.getElementById('lpDensity');
  const refSel = document.getElementById('lpRef');
  const recentGrid = document.getElementById('lpRecent');
  const enterBtn = document.getElementById('lpEnterEditor');
  const templatesBtn = document.getElementById('lpTemplates');
  const papersBtn = document.getElementById('lpPapers');
  const pdfBtn = document.getElementById('lpPdfBtn');
  const pdfFile = document.getElementById('lpPdfFile');

  const markEntered = () => {
    try { sessionStorage.setItem(SESSION_KEY, '1'); } catch {}
  };

  const syncHeader = (inLaunchpad) => {
    const label = document.querySelector('#brandHome span');
    if (label) label.textContent = inLaunchpad ? '进入工作台' : '返回主界面';
    const brand = document.getElementById('brandHome');
    if (brand) brand.title = inLaunchpad ? '进入工作台' : '返回主界面';
  };

  let hideTimer = null;
  const hide = () => {
    markEntered();
    clearTimeout(hideTimer);
    if (root.hidden) {
      document.body.classList.remove('in-launchpad');
      syncHeader(false);
      return;
    }
    root.classList.remove('is-open');
    document.body.classList.remove('in-launchpad');
    syncHeader(false);
    if (navigator.webdriver) {
      root.classList.remove('is-leaving');
      root.hidden = true;
      return;
    }
    root.classList.add('is-leaving');
    document.body.classList.add('workspace-entering');
    hideTimer = setTimeout(() => {
      root.classList.remove('is-leaving');
      root.hidden = true;
      setTimeout(() => document.body.classList.remove('workspace-entering'), 180);
    }, 260);
  };

  const show = () => {
    clearTimeout(hideTimer);
    root.classList.remove('is-leaving');
    document.body.classList.remove('workspace-entering');
    root.hidden = false;
    document.body.classList.add('in-launchpad');
    syncHeader(true);
    requestAnimationFrame(() => root.classList.add('is-open'));
    onShow?.();
    setTimeout(() => input?.focus(), 60);
  };

  const renderLessonTypes = (types = []) => {
    if (!lessonTypeSel || !Array.isArray(types) || !types.length) return;
    const prev = lessonTypeSel.value;
    lessonTypeSel.replaceChildren(
      new Option('自动匹配', ''),
      ...types.map((t) => new Option(t.name, t.id))
    );
    if (prev) lessonTypeSel.value = prev;
  };

  const renderRefOptions = ({ books = [], refs = [], papers = [] } = {}) => {
    if (!refSel) return;
    const prev = refSel.value;
    const frag = document.createDocumentFragment();
    frag.append(new Option('不用参照', ''));
    const addGroup = (label, items) => {
      if (!items.length) return;
      const g = document.createElement('optgroup');
      g.label = label;
      for (const [text, val] of items) g.append(new Option(text, val));
      frag.append(g);
    };
    addGroup('教材（按课题自动定位）', books.map((b) => [[b.title, b.grade].filter(Boolean).join(' · ') || b.id, 'book:' + b.id]));
    addGroup('模板 / 参照', refs.map((r) => [r.name || r.slug, 'ref:' + r.slug]));
    addGroup('参考试卷 / 试题', papers.map((p) => [[p.title, p.grade].filter(Boolean).join(' · ') || p.id, 'paper:' + p.id]));
    refSel.replaceChildren(frag);
    if (prev && Array.from(refSel.options).some((o) => o.value === prev)) refSel.value = prev;
  };

  const renderDecks = (decks = []) => {
    if (!recentGrid) return;
    recentGrid.replaceChildren();
    const list = decks.slice(0, 6);
    for (const d of list) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'lpCard';
      const title = document.createElement('strong');
      title.textContent = d.title || d.name;
      const meta = document.createElement('span');
      meta.textContent = `${d.pages || 0} 页`;
      card.append(title, meta);
      card.onclick = () => {
        hide();
        onOpenDeck?.(d.name);
      };
      recentGrid.append(card);
    }
  };

  const handleBookFile = (file) => {
    if (!file) return;
    onDropPdf?.(file);
  };

  pdfBtn?.addEventListener('click', () => pdfFile?.click());
  pdfFile?.addEventListener('change', () => {
    const f = pdfFile.files?.[0];
    pdfFile.value = '';
    if (f) handleBookFile(f);
  });

  if (form) {
    let dragDepth = 0;
    const setOver = (on) => form.classList.toggle('is-dragover', on);
    root.addEventListener('dragenter', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        dragDepth++;
        setOver(true);
      }
    });
    root.addEventListener('dragover', (e) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }
    });
    root.addEventListener('dragleave', () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setOver(false);
    });
    root.addEventListener('drop', (e) => {
      e.preventDefault();
      dragDepth = 0;
      setOver(false);
      const file = e.dataTransfer?.files?.[0];
      if (file) handleBookFile(file);
    });
  }

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const topic = input?.value.trim() || '';
    if (!topic) {
      form.classList.remove('is-shake');
      void form.offsetWidth;
      form.classList.add('is-shake');
      setTimeout(() => form.classList.remove('is-shake'), 420);
      input?.focus();
      input?.select?.();
      onEmptyTopic?.();
      return;
    }
    onQuickGenerate?.({
      title: topic,
      grade: gradeSel?.value || '七年级',
      lessonType: lessonTypeSel?.value || '',
      density: densitySel?.value || 'standard',
      refToken: refSel?.value || '',
    });
  });

  enterBtn?.addEventListener('click', () => {
    hide();
    onEnterEditor?.();
  });

  templatesBtn?.addEventListener('click', () => {
    onOpenTemplates?.();
  });

  papersBtn?.addEventListener('click', () => {
    onOpenPapers?.();
  });

  window.addEventListener('keydown', (e) => {
    if (!root.hidden && e.key === 'Escape' && !document.querySelector('dialog[open]')) {
      e.preventDefault();
      hide();
    }
  });

  // 首次打开（非自动化测试）默认呈现 Launchpad；可通过 ?launchpad=1 强制演示
  const maybeShow = () => {
    const force = new URLSearchParams(location.search).get('launchpad') === '1';
    if (force) { show(); return true; }
    let entered = false;
    try { entered = sessionStorage.getItem(SESSION_KEY) === '1'; } catch {}
    if (navigator.webdriver || entered) return false;
    show();
    return true;
  };

  return { show, hide, renderDecks, renderLessonTypes, renderRefOptions, maybeShow };
}
