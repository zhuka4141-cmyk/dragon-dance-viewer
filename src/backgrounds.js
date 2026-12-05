import worldIcon from 'lucide/icons/boxes.svg?raw';
import checkIcon from 'lucide/icons/check.svg?raw';

const scenes = [
  {
    id: 'tai-hang',
    name: 'Tai Hang · School Street',
    label: 'Free drive · 1:24 scale',
    author: 'Lord Jaraxxus',
    source: 'https://commons.wikimedia.org/wiki/Special:Redirect/page/136962680',
    license: 'CC BY-SA 4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
  },
  {
    id: 'spa',
    name: 'Spa-Francorchamps',
    label: 'Belgian Grand Prix · 1:24 scale',
    credit: 'Race a timed lap on the 1:24 scale Spa circuit.',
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
        'Reference photo by ',
        creditLink(scene.author, scene.source),
        ' · ',
        creditLink(scene.license, scene.licenseUrl),
        ' · Thumbnail cropped',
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
        error.textContent = 'Could not load the scene. Try again.';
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
