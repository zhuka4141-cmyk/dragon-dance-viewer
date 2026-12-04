import worldIcon from 'lucide/icons/boxes.svg?raw';
import checkIcon from 'lucide/icons/check.svg?raw';

const scenes = [
  {
    id: 'tai-hang',
    name: '大坑书馆街',
    label: '火龍文化館 · 实景重建',
    author: 'Lord Jaraxxus',
    source: 'https://commons.wikimedia.org/wiki/Special:Redirect/page/136962680',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  },
  {
    id: 'world-finals',
    name: '2022 世界总决赛微缩赛道',
    label: 'F1 in Schools · 20m CO₂ 竞速赛道',
    credit: '赛道与标识来自你提供的 STEP 和贴图',
  },
  {
    id: 'spa',
    name: '斯帕-弗朗科尔尚赛道',
    label: 'F1 比利时大奖赛 · 1:24 全赛道',
    credit: '真实比例 1:24 斯帕全赛道微缩模型（支持 350 km/h F1 单圈驾驶）',
  },
];

function creditLink(text, href) {
  const link = document.createElement('a');
  link.textContent = text;
  link.href = href;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  return link;
}

export function initScenePicker(stage, setWorld, onSceneChange) {
  const trigger = document.getElementById('scene-toggle');
  const picker = document.getElementById('scene-picker');
  const options = document.getElementById('scene-options');
  const credit = document.getElementById('scene-credit');
  const error = document.getElementById('scene-error');
  const choices = new Map();
  let request = 0;

  function showCurrent(scene) {
    if (!scene) return;
    for (const [id, button] of choices) button.setAttribute('aria-pressed', String(id === scene.id));
    credit.replaceChildren();
    if (scene.source) {
      credit.append(
        '参考照：',
        creditLink(scene.author, scene.source),
        ' · ',
        creditLink(scene.license, scene.licenseUrl),
        ' · 缩略图已裁切',
      );
    } else {
      credit.textContent = scene.credit;
    }
  }

  async function changeScene(scene) {
    const currentRequest = ++request;
    error.classList.remove('is-visible');
    error.textContent = '';
    options.setAttribute('aria-busy', 'true');
    if (picker.matches(':popover-open')) picker.hidePopover();
    try {
      if (!(await setWorld(scene.id)) || currentRequest !== request) return false;
      stage.dataset.scene = scene.id;
      showCurrent(scene);
      onSceneChange?.(scene.id);
      return true;
    } catch {
      if (currentRequest === request) {
        error.textContent = '场景加载失败，请重试。';
        error.classList.add('is-visible');
      }
      return false;
    } finally {
      if (currentRequest === request) options.removeAttribute('aria-busy');
    }
  }

  for (const scene of scenes) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'scene-option';
    const thumbnail = new Image();
    thumbnail.alt = '';
    thumbnail.src = `./assets/backdrop-${scene.id}-thumb.webp`;
    const label = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = scene.name;
    const caption = document.createElement('small');
    caption.textContent = scene.label;
    label.append(name, caption);
    const check = document.createElement('span');
    check.className = 'scene-check';
    check.setAttribute('aria-hidden', 'true');
    check.innerHTML = checkIcon;
    button.append(thumbnail, label, check);
    button.addEventListener('click', () => changeScene(scene));
    choices.set(scene.id, button);
    options.append(button);
  }
  showCurrent(scenes.find((scene) => scene.id === stage.dataset.scene));
  trigger.innerHTML = worldIcon;
  trigger.hidden = false;

  return {
    syncScene(id) {
      const scene = scenes.find((entry) => entry.id === id);
      if (!scene) return;
      stage.dataset.scene = scene.id;
      showCurrent(scene);
    },
    disable() {
      request++;
      options.removeAttribute('aria-busy');
      if (picker.matches(':popover-open')) picker.hidePopover();
      trigger.hidden = true;
    },
  };
}
