// 单活主气泡与跨 iframe 虚拟锚点管理器（零依赖）
// 借鉴：Floating UI (@floating-ui/dom, MIT) Virtual Element 跨 iframe 坐标换算与自动翻转防出屏，
//       Zag.js (@zag-js/dismissable, MIT) 全局单活层栈与双向点击外部关闭

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/** 将 iframe 内部矩形换算为父窗口视口坐标系中的虚拟锚点（Virtual Element） */
export function iframeRectToParentRect(iframeEl, innerRect) {
  if (!iframeEl || !innerRect) return null;
  const f = iframeEl.getBoundingClientRect();
  if (f.width < 2 || f.height < 2) return null;
  return {
    left: f.left + Number(innerRect.left || 0),
    top: f.top + Number(innerRect.top || 0),
    right: f.left + Number(innerRect.right || 0),
    bottom: f.top + Number(innerRect.bottom || 0),
    width: Number(innerRect.width || 0),
    height: Number(innerRect.height || 0),
  };
}

/** 计算浮层位置（支持 top / bottom / left / right 自动翻转与视口边界防裁切） */
export function computeFloatingCoords(anchorRect, popWidth, popHeight, {
  preferredSide = 'top',
  gap = 10,
  margin = 12,
  vw = 1440,
  vh = 900,
} = {}) {
  if (!anchorRect) {
    return {
      left: Math.round(clamp((vw - popWidth) / 2, margin, vw - popWidth - margin)),
      top: Math.round(clamp((vh - popHeight) / 2, margin, vh - popHeight - margin)),
      side: 'center',
    };
  }
  const candidates = {
    top: { left: anchorRect.left + anchorRect.width / 2 - popWidth / 2, top: anchorRect.top - popHeight - gap },
    bottom: { left: anchorRect.left + anchorRect.width / 2 - popWidth / 2, top: anchorRect.bottom + gap },
    right: { left: anchorRect.right + gap, top: anchorRect.top + anchorRect.height / 2 - popHeight / 2 },
    left: { left: anchorRect.left - popWidth - gap, top: anchorRect.top + anchorRect.height / 2 - popHeight / 2 },
  };
  const order = [preferredSide, 'top', 'bottom', 'right', 'left'].filter(
    (s, i, a) => s && candidates[s] && a.indexOf(s) === i
  );
  const fitsMainAxis = (side, c) => {
    if (side === 'top') return c.top >= margin;
    if (side === 'bottom') return c.top + popHeight <= vh - margin;
    if (side === 'left') return c.left >= margin;
    if (side === 'right') return c.left + popWidth <= vw - margin;
    return true;
  };
  let chosenSide = order[0];
  let chosen = candidates[chosenSide];
  for (const side of order) {
    const c = candidates[side];
    if (fitsMainAxis(side, c)) {
      chosenSide = side;
      chosen = c;
      break;
    }
  }
  return {
    left: Math.round(clamp(chosen.left, margin, Math.max(margin, vw - popWidth - margin))),
    top: Math.round(clamp(chosen.top, margin, Math.max(margin, vh - popHeight - margin))),
    side: chosenSide,
  };
}

/**
 * 全局单活主气泡管理器：
 * - 严格保证同一时刻最多 1 个主气泡处于激活态（打开新气泡前先 commitAndClose 旧气泡）
 * - 点击气泡外（含 iframe 内点击转发）或按 Esc 自动提交并关闭
 * - 切页、切课件、撤销或视口变更时通过 closeOnContextChange 自动收起，杜绝跨页串改
 */
export function createPopoverManager() {
  let current = null; // { id, el, contextKey, ignoreEls, onCommit, onClose, anchorFn, preferredSide }
  const hideTimers = new WeakMap();

  const cancelPendingHide = (el) => {
    const t = hideTimers.get(el);
    if (t) {
      clearTimeout(t);
      hideTimers.delete(el);
    }
    el?.classList.remove('is-closing');
  };

  const reposition = () => {
    if (!current || !current.el || current.el.hidden) return;
    const anchorRect = typeof current.anchorFn === 'function' ? current.anchorFn() : null;
    const pw = current.el.offsetWidth || 240;
    const ph = current.el.offsetHeight || 40;
    const pos = computeFloatingCoords(anchorRect, pw, ph, {
      preferredSide: current.preferredSide || 'top',
      vw: window.innerWidth,
      vh: window.innerHeight,
    });
    current.el.style.left = pos.left + 'px';
    current.el.style.top = pos.top + 'px';
    current.el.dataset.side = pos.side;
    // 动态锚定 transform-origin 到触发元素中心，实现「从哪长出、从哪收回」的 iOS 果冻动效
    if (anchorRect) {
      const ax = anchorRect.left + anchorRect.width / 2;
      const ay = anchorRect.top + anchorRect.height / 2;
      const ox = Math.round(clamp(ax - pos.left, 12, Math.max(12, pw - 12)));
      const oy = Math.round(clamp(ay - pos.top, 8, Math.max(8, ph - 8)));
      current.el.style.transformOrigin = `${ox}px ${oy}px`;
    } else {
      current.el.style.transformOrigin = '50% 50%';
    }
  };

  const close = (commit = true) => {
    if (!current) return false;
    const closing = current;
    current = null;
    window.removeEventListener('pointerdown', onParentPointerDown, true);
    window.removeEventListener('keydown', onKeyDown, true);
    window.removeEventListener('resize', reposition);
    if (commit && typeof closing.onCommit === 'function') {
      try { closing.onCommit(); } catch {}
    }
    if (closing.el) {
      const el = closing.el;
      el.classList.remove('is-open');
      if (typeof navigator !== 'undefined' && navigator.webdriver) {
        el.classList.remove('is-closing');
        el.hidden = true;
      } else {
        el.classList.add('is-closing');
        cancelPendingHide(el);
        el.classList.add('is-closing');
        const t = setTimeout(() => {
          hideTimers.delete(el);
          if (current?.el !== el) {
            el.classList.remove('is-closing');
            el.hidden = true;
          }
        }, 180);
        hideTimers.set(el, t);
      }
    }
    if (typeof closing.onClose === 'function') {
      try { closing.onClose(); } catch {}
    }
    return true;
  };

  const onParentPointerDown = (e) => {
    if (!current) return;
    if (document.querySelector('dialog[open]')) return;
    const target = e.target;
    if (target?.closest?.('dialog[open], .ML__keyboard')) return;
    if (current.el && current.el.contains(target)) return;
    if (Array.isArray(current.ignoreEls) && current.ignoreEls.some((el) => el && el.contains(target))) return;
    close(true);
  };

  const onKeyDown = (e) => {
    if (!current || e.key !== 'Escape') return;
    if (document.querySelector('dialog[open]')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    close(true);
  };

  const open = (spec) => {
    if (!spec || !spec.el) return;
    const reusingSameEl = Boolean(current && current.el === spec.el);
    if (current && current.id !== spec.id) {
      // 复用同一个浮层容器切换内容时，直接提交旧态，不触发隐藏
      const prev = current;
      current = null;
      if (typeof prev.onCommit === 'function') { try { prev.onCommit(); } catch {} }
      if (typeof prev.onClose === 'function') { try { prev.onClose(); } catch {} }
      if (!reusingSameEl && prev.el) {
        prev.el.classList.remove('is-open');
        prev.el.hidden = true;
      }
    }
    const wasOpen = Boolean(current || reusingSameEl);
    cancelPendingHide(spec.el);
    current = { ...spec };
    current.el.hidden = false;
    reposition();
    if (reusingSameEl) {
      spec.el.classList.remove('is-open');
      void spec.el.offsetWidth;
    }
    requestAnimationFrame(() => {
      if (current?.el === spec.el) spec.el.classList.add('is-open');
    });
    if (!wasOpen) {
      window.addEventListener('pointerdown', onParentPointerDown, true);
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('resize', reposition);
    }
  };

  const notifyIframePointerDown = () => {
    if (!current) return;
    // 若当前为主气泡（非跟随选中态的迷你条），在 iframe 内点击即视为点击外部并退出
    if (current.dismissOnIframeClick !== false) close(true);
  };

  const closeOnContextChange = (nextContextKey) => {
    if (!current) return;
    if (current.contextKey !== nextContextKey) close(true);
  };

  return {
    open,
    close,
    reposition,
    notifyIframePointerDown,
    closeOnContextChange,
    activeId: () => current?.id || null,
    isActive: (id) => (id ? current?.id === id : Boolean(current)),
  };
}

/** 分段控制器弹簧滑块跟随（借鉴 Apple Segmented Control，仅做 transform/width 合成动画） */
export function bindSlidingIndicator(container, activeSelector = '.is-active') {
  if (!container) return { sync: () => {} };
  let indicator = container.querySelector(':scope > .ck-seg-indicator');
  if (!indicator) {
    indicator = document.createElement('span');
    indicator.className = 'ck-seg-indicator';
    indicator.setAttribute('aria-hidden', 'true');
    container.prepend(indicator);
  }
  const sync = (instant = false) => {
    const activeEl = container.querySelector(activeSelector);
    if (!activeEl) {
      indicator.style.opacity = '0';
      return;
    }
    const left = activeEl.offsetLeft;
    const width = activeEl.offsetWidth;
    if (width < 2) {
      indicator.style.opacity = '0';
      return;
    }
    if (instant) indicator.style.transition = 'none';
    indicator.style.opacity = '1';
    indicator.style.width = width + 'px';
    indicator.style.transform = `translateX(${left}px)`;
    if (instant) {
      indicator.getBoundingClientRect();
      indicator.style.transition = '';
    }
  };
  window.addEventListener('resize', () => sync(true));
  requestAnimationFrame(() => sync(true));
  return { sync };
}
