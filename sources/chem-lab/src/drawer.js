/**
 * drawer.js — 左右浮层抽屉
 *
 * 悬停预览、点击固定、点空白处收起、Escape 收起。
 * 另外暴露 openDrawer(id)：给「点了节点自动展开详情」这类程序触发的场景用——
 * 面板内容更新了但抽屉还关着，用户就看不到（反应网络踩过这个坑）。
 */
const registry = new Map();

export function initDrawers() {
  registry.clear();
  for (const drawer of document.querySelectorAll('.lab-drawer')) {
    const button = drawer.querySelector('.lab-trigger');
    const aside = drawer.querySelector('aside');
    if (!button || !aside) continue;

    let pinned = false;
    // 宽屏下反应演示与自由探索的左右检查器默认常驻展开；
    // 用户可以手动收起，把舞台宽度还给分子。
    const docked = drawer.closest("#tab-react, #tab-explore") && matchMedia("(min-width: 1180px)");
    let userCollapsed = false;
    let lastOpen = null;
    const collapseBtn = document.createElement('button');
    collapseBtn.type = 'button';
    collapseBtn.className = 'lab-collapse';
    collapseBtn.setAttribute('aria-label', '收起面板');
    collapseBtn.title = '收起面板';
    collapseBtn.textContent = '收起';
    aside.insertBefore(collapseBtn, aside.firstChild);

    const emit = (open) => {
      drawer.classList.toggle('is-collapsed', !open);
      drawer.dispatchEvent(new CustomEvent('drawerchange', {
        bubbles: true,
        detail: { id: aside.id, open, docked: !!docked?.matches },
      }));
    };
    const setOpen = (open) => {
      open ||= !!docked?.matches && !userCollapsed;
      const changed = lastOpen !== open;
      lastOpen = open;
      aside.hidden = !open;
      button.setAttribute('aria-expanded', String(open));
      collapseBtn.setAttribute('aria-expanded', String(open));
      // 只在真实开关变化时通知舞台重新取景；否则每次点画布都会重置相机。
      if (changed) emit(open);
    };
    const toggle = () => {
      if (docked?.matches) {
        userCollapsed = !userCollapsed;
        pinned = false;
        setOpen(!userCollapsed);
      } else {
        pinned = !pinned;
        setOpen(pinned);
      }
    };
    drawer.addEventListener('pointerenter', (e) => { if (!docked?.matches && e.pointerType === 'mouse') setOpen(true); });
    drawer.addEventListener('pointerleave', () => { if (!docked?.matches && !pinned && !aside.contains(document.activeElement)) setOpen(false); });
    drawer.addEventListener('focusout', (e) => { if (!docked?.matches && !pinned && !drawer.contains(e.relatedTarget) && !drawer.matches(':hover')) setOpen(false); });
    button.addEventListener('click', toggle);
    collapseBtn.addEventListener('click', () => {
      if (docked?.matches) { userCollapsed = true; setOpen(false); }
      else { pinned = false; setOpen(false); }
      button.focus?.({ preventScroll: true });
    });

    const close = () => { pinned = false; setOpen(false); };
    docked?.addEventListener('change', () => {
      userCollapsed = false;
      close();
    });
    close();
    document.addEventListener('pointerdown', (e) => { if (!drawer.contains(e.target)) close(); });

    registry.set(aside.id, {
      open(pin = true) {
        // 延后一拍再打开：选中节点是在 pointerdown 里触发的，而 document 上的
        // 「点空白处收起」监听在同一事件的冒泡阶段之后执行，立刻打开会被它马上关掉
        setTimeout(() => { pinned = pin; setOpen(true); }, 0);
      },
      close,
    });
  }

  // Escape 收起全部抽屉：挂在 document 上，焦点在抽屉外面时也能收
  // （原来只挂在 drawer 上，焦点在页面上按 Escape 没有任何反应）
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    for (const d of registry.values()) d.close();
  });
}

/** 程序触发打开抽屉（id 是 aside 的 id，例如 'net-right'）。pin=true 时点空白处才收起。 */
export function openDrawer(id, { pin = true } = {}) {
  const d = registry.get(id);
  if (!d) return false;
  d.open(pin);
  return true;
}

export function closeDrawer(id) {
  registry.get(id)?.close();
}
