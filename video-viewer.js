// Keep fullscreen on the frame when playback moves between two video elements.
(() => {
  const button = document.getElementById('videoZoom');
  const frame = button.closest('.filmFrame');
  const dialog = frame.closest('dialog');
  const current = () => frame.querySelector('video:not(.standby)');
  const fullscreen = () => document.fullscreenElement || document.webkitFullscreenElement;
  const theme = document.querySelector('meta[name="theme-color"]');
  const normalTheme = theme.content;
  function control(className, text) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = className;
    item.textContent = text;
    item.hidden = true;
    return item;
  }
  const fit = control('videoFit', '完整畫面');
  const native = control('videoNative', '系統全螢幕');
  button.after(fit);
  frame.append(native);
  const label = document.createElement('span');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const icon = document.createElementNS(svg.namespaceURI, 'path');
  svg.append(icon);
  button.replaceChildren(svg, label);
  let fillWindow = false;
  let fitChoice = null;
  // Keep the sizing mode on the frame, across preview/original handoffs.
  function updateFit() {
    const video = current();
    const open = frame.classList.contains('expanded') && !!video;
    const ready = open && video.videoWidth > 0 && video.videoHeight > 0;
    const sameDirection = ready &&
      (video.videoWidth >= video.videoHeight) === (frame.clientWidth >= frame.clientHeight);
    const crop = open && (fitChoice ?? sameDirection);
    frame.classList.toggle('fillVideo', crop);
    fit.hidden = !open;
    fit.textContent = crop ? '完整畫面' : '填滿螢幕';
    // WebKit's native video player controls its own sizing. Offer it separately
    // if the host limits element fullscreen, but never launch a 10 s intro there.
    native.hidden = !ready || !fillWindow || !video.webkitEnterFullscreen ||
      video.webkitSupportsFullscreen === false || video.hasAttribute('data-intro');
  }
  fit.addEventListener('click', () => {
    fitChoice = !frame.classList.contains('fillVideo');
    updateFit();
  });
  native.addEventListener('click', () => {
    const video = current();
    if (!video || video.hasAttribute('data-intro')) return;
    try { video.webkitEnterFullscreen(); }
    catch { native.hidden = true; }
  });
  // Also handle rotation, another video selected by keyboard in management,
  // and a standby stream becoming visible after it has already loaded.
  const stage = frame.querySelector('#videoStage, #stage');
  new MutationObserver(updateFit).observe(stage, {
    childList:true, subtree:true, attributes:true, attributeFilter:['aria-hidden']
  });
  stage.addEventListener('loadedmetadata', updateFit, true);
  stage.addEventListener('resize', updateFit, true);
  if (window.ResizeObserver) new ResizeObserver(updateFit).observe(frame);
  else window.addEventListener('resize', updateFit);
  function render() {
    const expanded = fillWindow || fullscreen() === frame;
    if (!expanded) fitChoice = null;
    document.documentElement.classList.toggle('videoExpanded', expanded);
    theme.content = expanded ? '#000000' : normalTheme;
    frame.classList.toggle('expanded', expanded);
    updateFit();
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
    // Keep our edge-to-edge layout available on iPhone and in embedded browsers.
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
