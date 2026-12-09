/* Lightweight parent-frame bridge for unified scaling stage.
 * Reports current visual scene to outer shell without touching game logic, input, or save data. */
(() => {
  'use strict';
  if (window.parent === window) return;

  const targetOrigin =
    window.location.origin && window.location.origin !== 'null'
      ? window.location.origin
      : '*';

  let lastScene = '';

  function send(data) {
    try {
      window.parent.postMessage(data, targetOrigin);
    } catch {
      // Ignore postMessage failures when parent is unavailable
    }
  }

  function detectScene() {
    const body = document.body;
    if (!body) return 'title';
    if (body.classList.contains('title-mode')) return 'title';
    if (body.classList.contains('training-mode')) return 'training';
    const app = document.getElementById('app');
    if (!app) return 'other';
    if (app.querySelector('.ending-summary')) return 'ending-summary';
    if (app.querySelector('.ending-screen')) return 'ending';
    if (app.querySelector('.report-screen')) return 'report';
    if (app.querySelector('.opening-stage')) return 'opening';
    if (app.querySelector('.novel-controls')) return 'novel-controls';
    if (app.querySelector('.event-screen')) return 'event';
    return 'other';
  }

  function reportScene() {
    const scene = detectScene();
    if (scene !== lastScene) {
      lastScene = scene;
      send({ type: 'elsen-scene', scene });
    }
  }

  document.documentElement.setAttribute('data-unified-stage', '');

  window.addEventListener('message', (event) => {
    if (event.source !== window.parent) return;
    if (targetOrigin !== '*' && event.origin !== targetOrigin) return;
    if (event.data?.type === 'elsen-unified-stage') {
      document.documentElement.toggleAttribute('data-unified-stage', event.data.active !== false);
      lastScene = '';
      reportScene();
    }
  });

  function startObserver() {
    reportScene();
    if (document.body) {
      const obs = new MutationObserver(reportScene);
      obs.observe(document.body, {
        attributes: true,
        attributeFilter: ['class'],
        childList: true,
        subtree: true,
      });
    }
    send({ type: 'elsen-child-ready' });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver);
  } else {
    startObserver();
  }
})();
