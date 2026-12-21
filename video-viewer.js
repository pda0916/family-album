// Keep fullscreen on the frame when playback moves between two video elements.
(() => {
  const button = document.getElementById('videoZoom');
  const frame = button.closest('.filmFrame');
  const dialog = frame.closest('dialog');
  const current = () => frame.querySelector('video:not(.standby)');
  const fullscreen = () => document.fullscreenElement || document.webkitFullscreenElement;
  const label = document.createElement('span');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const icon = document.createElementNS(svg.namespaceURI, 'path');
  svg.append(icon);
  button.replaceChildren(svg, label);
  let fillWindow = false;
  function render() {
    const expanded = fillWindow || fullscreen() === frame;
    frame.classList.toggle('expanded', expanded);
    label.textContent = expanded ? '縮小' : '全螢幕';
    icon.setAttribute('d', expanded ?
      'M3 9h6V3m6 0v6h6m0 6h-6v6M9 21v-6H3' :
      'M3 9V4a1 1 0 0 1 1-1h5m6 0h5a1 1 0 0 1 1 1v5m0 6v5a1 1 0 0 1-1 1h-5m-6 0H4a1 1 0 0 1-1-1v-5');
  }
  function restore() {
    fillWindow = false;
    if (fullscreen() === frame) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) Promise.resolve(exit.call(document)).catch(render);
    }
    render();
  }
  function maximize() {
    if (!dialog.open || !current()) return;
    fillWindow = true;
    render();
  }
  button.addEventListener('click', async () => {
    if (fillWindow || fullscreen() === frame) return restore();
    const video = current();
    if (!video) return;
    const request = frame.requestFullscreen || frame.webkitRequestFullscreen;
    if (request && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled) !== false) {
      try {
        await request.call(frame);
        if (!dialog.open) restore();
        return;
      } catch { /* Embedded browsers can prohibit native fullscreen. */ }
    }
    // iPhone can offer native video fullscreen without element fullscreen.
    // A ten-second opening would dismiss the native player at the handoff.
    if (video.webkitEnterFullscreen && video.readyState >= 1 && !video.hasAttribute('data-intro')) {
      try {
        video.webkitEnterFullscreen();
        return;
      } catch { /* Still allow a full-window view. */ }
    }
    maximize();
  });
  for (const event of ['fullscreenchange','webkitfullscreenchange']) {
    document.addEventListener(event, render);
  }
  dialog.addEventListener('cancel', event => {
    if (fillWindow || fullscreen() === frame) {
      event.preventDefault();
      restore();
    }
  });
  dialog.addEventListener('close', () => { if (!dialog.open) restore(); });
  window.addEventListener('pagehide', restore);
  frame.addEventListener('error', event => {
    queueMicrotask(() => {
      if (event.target === current() && !event.target.hasAttribute('data-intro')) restore();
    });
  }, true);
  render();
})();
