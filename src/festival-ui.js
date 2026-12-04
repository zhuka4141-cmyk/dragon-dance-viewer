import flameIcon from 'lucide/icons/flame.svg?raw';

/**
 * 在右上工具栏注入「舞火龍」入口，并在舞台底部挂接中秋夜火龙控制浮层。
 * 完全不修改 index.html / style.css，避免并发分支冲突。
 */
export function initFestivalUi({ stage, getViewer, switchWorld, syncScene, enterOverview }) {
  const tools = stage.querySelector('.scene-tools');
  if (!tools) return { disable() {} };

  const toggleBtn = document.createElement('button');
  toggleBtn.id = 'festival-toggle';
  toggleBtn.type = 'button';
  toggleBtn.className = 'tool-button tool-accent';
  toggleBtn.setAttribute('aria-pressed', 'false');
  toggleBtn.title = '开启大坑舞火龍中秋夜盛典';
  toggleBtn.innerHTML = `<span class="btn-icon" aria-hidden="true">${flameIcon}</span><span class="festival-btn-label">舞火龍</span>`;
  const toggleLabel = toggleBtn.querySelector('.festival-btn-label');
  tools.prepend(toggleBtn);

  const hud = document.createElement('div');
  hud.id = 'festival-hud';
  hud.className = 'festival-hud';
  hud.setAttribute('aria-hidden', 'true');
  hud.innerHTML = `
    <div class="festival-hud-info">
      <span class="festival-hud-title">大坑舞火龍 · 中秋夜</span>
      <span id="festival-phase-text" class="festival-hud-phase">蓮花宮前 · 點睛起龍</span>
    </div>
    <div class="festival-hud-actions">
      <button id="festival-follow-btn" class="festival-btn" type="button" aria-pressed="true">跟拍火龍</button>
      <button id="festival-mute-btn" class="festival-btn" type="button" aria-pressed="false">静音</button>
      <button id="festival-stop-btn" class="festival-btn is-stop" type="button">结束</button>
    </div>
  `;
  stage.append(hud);

  const phaseEl = hud.querySelector('#festival-phase-text');
  const followBtn = hud.querySelector('#festival-follow-btn');
  const muteBtn = hud.querySelector('#festival-mute-btn');
  const stopBtn = hud.querySelector('#festival-stop-btn');

  let busy = false;
  let disabled = false;

  function syncHud() {
    const viewer = getViewer();
    const state = viewer?.getFestivalState?.();
    const active = Boolean(state && state.active);
    toggleBtn.classList.toggle('is-active', active);
    toggleBtn.setAttribute('aria-pressed', String(active));
    stage.classList.toggle('is-festival', active);
    hud.classList.toggle('is-visible', active);
    hud.setAttribute('aria-hidden', String(!active));
    if (active) {
      phaseEl.textContent = state.label || '大坑火龍巡遊';
      followBtn.setAttribute('aria-pressed', String(Boolean(state.follow)));
      muteBtn.setAttribute('aria-pressed', String(Boolean(state.muted)));
      muteBtn.textContent = state.muted ? '已静音' : '静音';
    }
  }

  toggleBtn.addEventListener('click', async () => {
    if (busy || disabled) return;
    const viewer = getViewer();
    if (!viewer) return;

    const current = viewer.getFestivalState?.();
    if (current?.active) {
      await viewer.setFestival(false);
      syncHud();
      return;
    }

    busy = true;
    toggleBtn.classList.add('is-loading');
    toggleLabel.textContent = '点燃火龍…';
    try {
      if (viewer.getWorldId() !== 'tai-hang') {
        const switched = await switchWorld('tai-hang');
        if (!switched) return;
        syncScene('tai-hang');
      }
      enterOverview();
      await viewer.setFestival(true);
      syncHud();
    } catch (err) {
      console.error(err);
    } finally {
      busy = false;
      toggleBtn.classList.remove('is-loading');
      toggleLabel.textContent = '舞火龍';
    }
  });

  followBtn.addEventListener('click', () => {
    const viewer = getViewer();
    const cur = viewer?.getFestivalState?.();
    if (!viewer || !cur?.active) return;
    viewer.setFestivalFollow(!cur.follow);
    syncHud();
  });

  muteBtn.addEventListener('click', () => {
    const viewer = getViewer();
    const cur = viewer?.getFestivalState?.();
    if (!viewer || !cur?.active) return;
    viewer.setFestivalMuted(!cur.muted);
    syncHud();
  });

  stopBtn.addEventListener('click', async () => {
    const viewer = getViewer();
    if (!viewer) return;
    await viewer.setFestival(false);
    syncHud();
  });

  const pollId = setInterval(syncHud, 250);

  function disable() {
    disabled = true;
    clearInterval(pollId);
    toggleBtn.hidden = true;
    stage.classList.remove('is-festival');
    hud.classList.remove('is-visible');
    hud.setAttribute('aria-hidden', 'true');
  }

  return { disable, syncHud };
}
