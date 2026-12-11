/* Unified aspect-ratio scaling and Fullscreen controller.
 * Keeps game logic, gameplay design, controls, and save data untouched. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else api.mount(root);
})(typeof window !== 'undefined' ? window : this, () => {
  'use strict';

  // Exact native design resolution of title_screen.webp & elsen_training_ui_bg_v2.webp (16:9 class)
  const design = { width: 1672, height: 941 };

  function computeGeometry(availLeft, availTop, availWidth, availHeight) {
    const safeW = Math.max(1, availWidth);
    const safeH = Math.max(1, availHeight);
    const scale = Math.min(safeW / design.width, safeH / design.height);
    const width = design.width * scale;
    const height = design.height * scale;
    const left = availLeft + (safeW - width) / 2;
    const top = availTop + (safeH - height) / 2;
    return {
      scale,
      width,
      height,
      left,
      top,
      right: left + width,
      bottom: top + height,
    };
  }

  function readSafeInsets(doc, win) {
    const probe = doc.getElementById('safe-area-probe');
    if (!probe || typeof win.getComputedStyle !== 'function') {
      return { top: 0, right: 0, bottom: 0, left: 0 };
    }
    const cs = win.getComputedStyle(probe);
    return {
      top: parseFloat(cs.paddingTop) || 0,
      right: parseFloat(cs.paddingRight) || 0,
      bottom: parseFloat(cs.paddingBottom) || 0,
      left: parseFloat(cs.paddingLeft) || 0,
    };
  }

  function readViewport(win, doc) {
    const vv = win.visualViewport;
    const useVV = Boolean(vv && (!vv.scale || vv.scale <= 1.02));
    const width = Math.max(
      1,
      useVV ? vv.width : (doc.documentElement.clientWidth || win.innerWidth || 1)
    );
    const height = Math.max(
      1,
      useVV ? vv.height : (doc.documentElement.clientHeight || win.innerHeight || 1)
    );
    const offsetLeft = useVV ? (vv.offsetLeft || 0) : 0;
    const offsetTop = useVV ? (vv.offsetTop || 0) : 0;
    return { width, height, offsetLeft, offsetTop };
  }

  function getFullscreenElement(doc) {
    return (
      doc.fullscreenElement ||
      doc.webkitFullscreenElement ||
      doc.mozFullScreenElement ||
      doc.msFullscreenElement ||
      null
    );
  }

  function canUseFullscreen(doc) {
    const target = doc.documentElement;
    if (!target) return false;
    const hasRequest = Boolean(
      target.requestFullscreen ||
      target.webkitRequestFullscreen ||
      target.mozRequestFullScreen ||
      target.msRequestFullscreen
    );
    if (!hasRequest) return false;
    if (typeof doc.fullscreenEnabled === 'boolean') return doc.fullscreenEnabled;
    if (typeof doc.webkitFullscreenEnabled === 'boolean') return doc.webkitFullscreenEnabled;
    if (typeof doc.mozFullScreenEnabled === 'boolean') return doc.mozFullScreenEnabled;
    if (typeof doc.msFullscreenEnabled === 'boolean') return doc.msFullscreenEnabled;
    return true;
  }

  async function requestFullscreenSafe(doc) {
    const target = doc.documentElement;
    if (!target) return false;
    if (typeof target.requestFullscreen === 'function') {
      try {
        await target.requestFullscreen({ navigationUI: 'hide' });
        return true;
      } catch {
        // Retry without options for browsers that reject navigationUI dictionary
        await target.requestFullscreen();
        return true;
      }
    }
    const legacy =
      target.webkitRequestFullscreen ||
      target.mozRequestFullScreen ||
      target.msRequestFullscreen;
    if (typeof legacy === 'function') {
      const result = legacy.call(target);
      if (result && typeof result.then === 'function') await result;
      return true;
    }
    return false;
  }

  async function exitFullscreenSafe(doc) {
    const exit =
      doc.exitFullscreen ||
      doc.webkitExitFullscreen ||
      doc.mozCancelFullScreen ||
      doc.msExitFullscreen;
    if (typeof exit === 'function') {
      const result = exit.call(doc);
      if (result && typeof result.then === 'function') await result;
      return true;
    }
    return false;
  }

  function detectIOS(win) {
    const nav = win.navigator || {};
    const ua = nav.userAgent || '';
    return (
      /iP(hone|ad|od)/.test(ua) ||
      (nav.platform === 'MacIntel' && (nav.maxTouchPoints || 0) > 1)
    );
  }

  function isStandaloneMode(win) {
    const nav = win.navigator || {};
    if (nav.standalone === true) return true;
    return Boolean(
      win.matchMedia && (
        win.matchMedia('(display-mode: standalone)').matches ||
        win.matchMedia('(display-mode: fullscreen)').matches
      )
    );
  }

  function detectDeviceContext(win) {
    const nav = win.navigator || {};
    const ua = nav.userAgent || '';
    const isIOS = detectIOS(win);
    const isAndroid = /Android/i.test(ua);
    const isPWA = isStandaloneMode(win);
    const coarsePointer = Boolean(win.matchMedia && win.matchMedia('(pointer: coarse)').matches);
    const screenW = (win.screen && win.screen.width) || win.innerWidth || 0;
    const screenH = (win.screen && win.screen.height) || win.innerHeight || 0;
    const minScreen = Math.min(screenW || 9999, screenH || 9999);
    const isPhoneUA = /iPhone|iPod/i.test(ua) || (isAndroid && /Mobile/i.test(ua));
    const isTabletUA = /iPad/i.test(ua) || (nav.platform === 'MacIntel' && (nav.maxTouchPoints || 0) > 1);
    const isSmartphone = Boolean(
      isPhoneUA || (!isTabletUA && coarsePointer && minScreen > 0 && minScreen <= 640)
    );
    return {
      isIOS,
      isAndroid,
      isPWA,
      isSmartphone,
      isSmartphonePWA: isPWA && isSmartphone,
    };
  }

  function mount(win) {
    const doc = win.document;
    const frame = doc.getElementById('game-frame');
    const holder = doc.getElementById('canvas-holder');
    const fsBtn = doc.getElementById('fullscreen-btn');
    const fsLabel = doc.getElementById('fullscreen-btn-label');
    const fsPrompt = doc.getElementById('fullscreen-prompt');
    const fsPromptAction = doc.getElementById('fullscreen-prompt-action');
    const fsPromptClose = doc.getElementById('fullscreen-prompt-close');
    const toast = doc.getElementById('fullscreen-toast');
    const toastText = doc.getElementById('fullscreen-toast-text');
    const toastClose = doc.getElementById('fullscreen-toast-close');
    const rotateGuide = doc.getElementById('rotate-guide');
    const rotateTitle = doc.getElementById('rotate-guide-title');
    const rotateDesc = doc.getElementById('rotate-guide-desc');
    const rotateClose = doc.getElementById('rotate-guide-close');
    const pwaTitleBar = doc.getElementById('pwa-title-bar');
    const pwaUpdateBanner = doc.getElementById('pwa-update-banner');

    if (!frame || !holder) return;

    let currentScene = 'title';
    let dismissRotate = false;
    let dismissPrompt = false;
    let toastTimer = null;
    let paintQueued = false;
    let settleTimers = [];
    const sceneListeners = new Set();

    const query = new URLSearchParams(win.location.search);
    query.delete('canvas-preview');
    query.delete('source');
    const targetOrigin = win.location.origin && win.location.origin !== 'null'
      ? win.location.origin
      : '*';

    const frameUrl =
      'desktop-game.html?ui=76' +
      (query.size ? '&' + query.toString() : '') +
      win.location.hash;
    frame.src = frameUrl;

    function notifyChild() {
      try {
        frame.contentWindow?.postMessage(
          { type: 'elsen-unified-stage', active: true, width: design.width, height: design.height },
          targetOrigin
        );
      } catch {
        // Ignore cross-origin or unloaded frame errors
      }
    }

    function hideToast() {
      if (toastTimer) {
        win.clearTimeout(toastTimer);
        toastTimer = null;
      }
      if (toast) toast.hidden = true;
    }

    function showToast(message, durationMs = 7000) {
      if (!toast || !toastText) return;
      toastText.textContent = message;
      toast.hidden = false;
      positionToast();
      if (toastTimer) win.clearTimeout(toastTimer);
      toastTimer = win.setTimeout(hideToast, durationMs);
    }

    function positionToast() {
      if (!toast || toast.hidden) return;
      const vp = readViewport(win, doc);
      const insets = readSafeInsets(doc, win);
      let top = insets.top + 14;
      if (fsBtn && !fsBtn.hidden) {
        const btnRect = fsBtn.getBoundingClientRect();
        if (btnRect.height > 0) {
          top = Math.min(vp.height - insets.bottom - 90, btnRect.bottom + 8);
        }
      }
      toast.style.top = `${Math.max(insets.top + 10, top)}px`;
      toast.style.right = `${Math.max(12, insets.right + 12)}px`;
      toast.style.left = 'auto';
    }

    function syncFullscreenButtonState() {
      const dev = detectDeviceContext(win);
      doc.documentElement.dataset.pwa = dev.isPWA ? 'true' : 'false';
      doc.documentElement.dataset.smartphonePwa = dev.isSmartphonePWA ? 'true' : 'false';

      if (!fsBtn || !fsLabel) return;
      const active = Boolean(getFullscreenElement(doc));
      const label = active ? 'EXIT FULLSCREEN' : 'FULLSCREEN';
      fsBtn.dataset.active = active ? 'true' : 'false';
      fsBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
      fsLabel.textContent = label;
      fsBtn.title = label;
      fsBtn.setAttribute(
        'aria-label',
        active ? '全画面表示を解除' : '全画面表示に切り替え'
      );
      doc.documentElement.toggleAttribute('data-fullscreen', active);
    }

    function positionControls(vp, insets, geom) {
      const dev = detectDeviceContext(win);
      const availTop = vp.offsetTop + insets.top;
      const availBottom = vp.offsetTop + vp.height - insets.bottom;
      const isTitle = currentScene === 'title';
      const isFullscreen = Boolean(getFullscreenElement(doc));
      const topMargin = geom.top - availTop;
      const isPortrait = vp.height > vp.width * 1.1;

      // Smartphone PWA hides the fullscreen toggle cleanly (zero leftover space);
      // PC Browser, PC PWA, and Smartphone Browser preserve the existing fullscreen toggle.
      const hideFullscreenBtn = dev.isSmartphonePWA;

      if (fsBtn) {
        fsBtn.hidden = hideFullscreenBtn;
        if (!hideFullscreenBtn) {
          const iconOnly = !isTitle;
          fsBtn.dataset.scene = currentScene;
          fsBtn.dataset.iconOnly = iconOnly ? 'true' : 'false';
          fsBtn.dataset.compact = 'false';

          if (isTitle) {
            fsBtn.style.removeProperty('--fs-icon-size');
            const edgeX = Math.max(10, Math.min(16, geom.width * 0.014));
            const stageRightInset = Math.max(insets.right + edgeX, vp.width - geom.right + edgeX);
            let topPx;
            if (isPortrait && topMargin >= 110) {
              const btnH = fsBtn.offsetHeight || 46;
              topPx = Math.max(availTop + 14, geom.top - btnH - 16);
            } else {
              const edgeY = Math.max(14, Math.min(26, geom.height * 0.032));
              topPx = geom.top + edgeY;
            }
            fsBtn.style.left = 'auto';
            fsBtn.style.right = `${Math.round(stageRightInset)}px`;
            fsBtn.style.top = `${Math.round(topPx)}px`;
            fsBtn.style.transform = 'none';
          } else if (currentScene === 'training') {
            // Keep outer letterbox bars completely empty: dock inside the green top bar right beside the BGM slider
            const barH = geom.height * 0.064;
            const dockedSize = Math.round(Math.max(20, Math.min(34, barH * 0.66)));
            fsBtn.style.setProperty('--fs-icon-size', `${dockedSize}px`);
            fsBtn.style.right = 'auto';
            fsBtn.style.left = `${Math.round(geom.left + geom.width * 0.728 - dockedSize / 2)}px`;
            fsBtn.style.top = `${Math.round(geom.top + (barH - dockedSize) / 2)}px`;
            fsBtn.style.transform = 'none';
          } else {
            // Keep outer letterbox bars completely empty: sit neatly inside the top-right corner of the game stage
            const cornerSize = Math.round(Math.max(22, Math.min(34, geom.height * 0.044)));
            const stageRightPad = Math.max(insets.right + 6, vp.width - geom.right + Math.max(6, geom.width * 0.01));
            const stageTopPad = geom.top + Math.max(6, geom.height * 0.015);
            fsBtn.style.setProperty('--fs-icon-size', `${cornerSize}px`);
            fsBtn.style.left = 'auto';
            fsBtn.style.right = `${Math.round(stageRightPad)}px`;
            fsBtn.style.top = `${Math.round(stageTopPad)}px`;
            fsBtn.style.transform = 'none';
          }
        }
      }

      // Title-screen fullscreen recommendation callout (disappears once fullscreen, PWA, or gameplay begins)
      if (fsPrompt && fsPromptAction) {
        const supported = canUseFullscreen(doc);
        const showPrompt =
          !hideFullscreenBtn &&
          isTitle &&
          !isFullscreen &&
          !dev.isPWA &&
          !dismissPrompt &&
          (!toast || toast.hidden) &&
          (supported || dev.isIOS);
        fsPrompt.hidden = !showPrompt;
        if (showPrompt && fsBtn) {
          fsPromptAction.textContent =
            !supported && dev.isIOS
              ? 'ホーム画面に追加で全画面プレイ可能'
              : '全画面でのプレイがおすすめです';
          const btnRect = fsBtn.getBoundingClientRect();
          const placeLeft = isPortrait && topMargin >= 110 && btnRect.left > 240;
          fsPrompt.dataset.side = placeLeft ? 'left' : 'below';
          if (placeLeft) {
            const promptH = fsPrompt.offsetHeight || 34;
            fsPrompt.style.left = 'auto';
            fsPrompt.style.right = `${Math.round(vp.width - btnRect.left + 12)}px`;
            fsPrompt.style.top = `${Math.round(btnRect.top + (btnRect.height - promptH) / 2)}px`;
          } else {
            fsPrompt.style.left = 'auto';
            fsPrompt.style.right = fsBtn.style.right || `${Math.round(insets.right + 12)}px`;
            fsPrompt.style.top = `${Math.round(btnRect.bottom + 9)}px`;
          }
        }
      }

      // Title-screen PWA utility bar (install button + save transfer) positioned cleanly without overlapping logo or buttons
      if (pwaTitleBar && !pwaTitleBar.hidden && isTitle) {
        const edgeX = Math.max(10, Math.min(18, geom.width * 0.014));
        const edgeY = Math.max(10, Math.min(20, geom.height * 0.022));
        if (isPortrait && topMargin >= 110) {
          const barH = pwaTitleBar.offsetHeight || 40;
          const topPx = Math.max(availTop + 14, geom.top - barH - 16);
          pwaTitleBar.style.top = `${Math.round(topPx)}px`;
          pwaTitleBar.style.bottom = 'auto';
          if (hideFullscreenBtn) {
            pwaTitleBar.style.left = '50%';
            pwaTitleBar.style.right = 'auto';
            pwaTitleBar.style.transform = 'translateX(-50%)';
          } else {
            pwaTitleBar.style.left = `${Math.round(Math.max(insets.left + 10, geom.left + 10))}px`;
            pwaTitleBar.style.right = 'auto';
            pwaTitleBar.style.transform = 'none';
          }
        } else {
          const stageRightInset = Math.max(insets.right + edgeX, vp.width - geom.right + edgeX);
          const stageBottomInset = Math.max(insets.bottom + edgeY, vp.height - geom.bottom + edgeY);
          pwaTitleBar.style.left = 'auto';
          pwaTitleBar.style.right = `${Math.round(stageRightInset)}px`;
          pwaTitleBar.style.top = 'auto';
          pwaTitleBar.style.bottom = `${Math.round(stageBottomInset)}px`;
          pwaTitleBar.style.transform = 'none';
        }
      }

      // Auto-update notification banner sits neatly near top-center inside safe area
      if (pwaUpdateBanner && !pwaUpdateBanner.hidden) {
        pwaUpdateBanner.style.top = `${Math.round(availTop + 10)}px`;
      }

      positionToast();

      // Portrait orientation guidance for horizontal 16:9 game
      if (rotateGuide) {
        const portraitNow = vp.height > vp.width * 1.05;
        if (!portraitNow) {
          // Reset dismissal once device returns to landscape so rotating back to portrait guides again
          dismissRotate = false;
        }
        const isTouchOrSmall =
          dev.isSmartphone ||
          (win.matchMedia && win.matchMedia('(pointer: coarse)').matches) ||
          Math.min(vp.width, vp.height) <= 900;
        const shouldShow = portraitNow && isTouchOrSmall && !dismissRotate;
        rotateGuide.hidden = !shouldShow;
        rotateGuide.dataset.mode = dev.isSmartphonePWA ? 'pwa' : 'browser';
        if (shouldShow) {
          if (rotateTitle && rotateDesc) {
            if (dev.isSmartphonePWA) {
              rotateTitle.textContent = '端末を横向きにしてください';
              rotateDesc.textContent = 'アプリ版では横画面・全画面でのプレイを標準としています。';
            } else {
              rotateTitle.textContent = '横画面でのプレイをおすすめします';
              rotateDesc.textContent = '端末を横向きにすると、画面をより大きく快適に表示できます。';
            }
          }
          const bottomSpace = availBottom - geom.bottom;
          const bottomOffset =
            bottomSpace >= 96
              ? Math.round(insets.bottom + Math.max(14, (bottomSpace - 68) / 2))
              : Math.round(insets.bottom + 12);
          rotateGuide.style.bottom = `${bottomOffset}px`;
        }
      }
    }

    function paint() {
      const vp = readViewport(win, doc);
      const insets = readSafeInsets(doc, win);
      const availLeft = vp.offsetLeft + insets.left;
      const availTop = vp.offsetTop + insets.top;
      const availWidth = Math.max(1, vp.width - insets.left - insets.right);
      const availHeight = Math.max(1, vp.height - insets.top - insets.bottom);

      const geom = computeGeometry(availLeft, availTop, availWidth, availHeight);

      holder.style.left = `${geom.left}px`;
      holder.style.top = `${geom.top}px`;
      holder.style.width = `${geom.width}px`;
      holder.style.height = `${geom.height}px`;

      // Unified scale using CSS 2D transform: preserves aspect ratio and exact pointer/tap coordinates across browsers
      frame.style.width = `${design.width}px`;
      frame.style.height = `${design.height}px`;
      frame.style.transform = `scale(${geom.scale})`;

      syncFullscreenButtonState();
      positionControls(vp, insets, geom);
    }

    function schedulePaint(withSettle = false) {
      if (!paintQueued) {
        paintQueued = true;
        win.requestAnimationFrame(() => {
          paintQueued = false;
          paint();
        });
      }
      if (withSettle) {
        for (const id of settleTimers) win.clearTimeout(id);
        settleTimers = [
          win.setTimeout(paint, 120),
          win.setTimeout(paint, 320),
        ];
      }
    }

    if (fsBtn) {
      fsBtn.addEventListener('click', async () => {
        hideToast();
        const active = Boolean(getFullscreenElement(doc));
        if (active) {
          try {
            await exitFullscreenSafe(doc);
          } catch {
            // Ignore exit errors and let user continue normally
          }
          schedulePaint(true);
          return;
        }

        const dev = detectDeviceContext(win);
        if (!canUseFullscreen(doc)) {
          if (dev.isPWA) {
            showToast('ホーム画面から全画面（Webアプリ）モードで起動中です。');
          } else {
            showToast(
              dev.isIOS
                ? 'iPhoneでは共有メニューから「ホーム画面に追加」し、ホーム画面から起動すると全画面でプレイできます。'
                : 'お使いのブラウザーでは全画面表示を利用できません。このまま通常表示でプレイできます。'
            );
          }
          return;
        }

        try {
          const ok = await requestFullscreenSafe(doc);
          if (ok && dev.isSmartphone) {
            try {
              if (win.screen?.orientation?.lock) {
                await win.screen.orientation.lock('landscape');
              }
            } catch {
              // Safe fallback when orientation lock is unsupported
            }
          }
          if (!ok) {
            showToast(
              dev.isIOS
                ? 'iPhoneでは共有メニューから「ホーム画面に追加」すると全画面でプレイできます。'
                : '全画面表示に切り替えられませんでした。通常表示のままプレイできます。'
            );
          }
        } catch {
          showToast(
            dev.isIOS
              ? 'iPhoneでは共有メニューから「ホーム画面に追加」し、ホーム画面から起動すると全画面でプレイできます。'
              : 'この環境では全画面表示に切り替えられませんでした。通常表示のままプレイできます。'
          );
        } finally {
          schedulePaint(true);
        }
      });
    }

    if (fsPromptAction && fsBtn) {
      fsPromptAction.addEventListener('click', () => {
        fsBtn.click();
      });
    }

    if (fsPromptClose) {
      fsPromptClose.addEventListener('click', () => {
        dismissPrompt = true;
        if (fsPrompt) fsPrompt.hidden = true;
      });
    }

    if (toastClose) {
      toastClose.addEventListener('click', () => {
        hideToast();
        schedulePaint();
      });
    }

    if (rotateClose) {
      rotateClose.addEventListener('click', () => {
        dismissRotate = true;
        if (rotateGuide) rotateGuide.hidden = true;
      });
    }

    frame.addEventListener('load', () => {
      notifyChild();
      schedulePaint();
    });

    win.addEventListener('message', (event) => {
      if (event.source !== frame.contentWindow) return;
      if (targetOrigin !== '*' && event.origin !== targetOrigin) return;
      const data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'elsen-child-ready') {
        notifyChild();
      } else if (data.type === 'elsen-scene' && typeof data.scene === 'string') {
        if (currentScene !== data.scene) {
          currentScene = data.scene;
          doc.documentElement.dataset.scene = currentScene;
          for (const listener of sceneListeners) {
            try {
              listener(currentScene);
            } catch {
              // Keep scene pipeline resilient
            }
          }
          schedulePaint();
        }
      }
    });

    const onResize = () => schedulePaint(false);
    const onSettle = () => schedulePaint(true);

    win.addEventListener('resize', onResize, { passive: true });
    win.addEventListener('orientationchange', onSettle, { passive: true });
    win.addEventListener('pageshow', onSettle, { passive: true });
    win.visualViewport?.addEventListener('resize', onResize, { passive: true });
    win.visualViewport?.addEventListener('scroll', onResize, { passive: true });

    for (const evt of [
      'fullscreenchange',
      'webkitfullscreenchange',
      'mozfullscreenchange',
      'MSFullscreenChange',
    ]) {
      doc.addEventListener(evt, onSettle);
    }

    win.ELSEN_SHELL = {
      getScene: () => currentScene,
      getDeviceContext: () => detectDeviceContext(win),
      onSceneChange: (cb) => {
        if (typeof cb === 'function') sceneListeners.add(cb);
        return () => sceneListeners.delete(cb);
      },
      schedulePaint,
      showToast,
      reloadGameFrame: () => {
        try {
          if (frame.contentWindow) {
            frame.contentWindow.location.reload();
          } else {
            frame.src = frameUrl;
          }
        } catch {
          frame.src = frameUrl;
        }
      },
    };

    paint();
  }

  return { design, computeGeometry, detectDeviceContext, mount };
});
