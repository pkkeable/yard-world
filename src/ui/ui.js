// The on-screen controls. Big buttons, plain words.
import { el, clockLabel } from './dom.js';
import { DEMO, SOURCE_URL } from '../demo.js';
import { touchFirst, tooSmallToEdit } from '../device.js';

// On a phone or tablet the view from above is the one that works by finger (one finger turns, a pinch zooms,
// two fingers slide). Walking looks around by finger but moves only with keys, and the plan editor's panels
// need a bigger screen than a phone's, so the app says both instead of leaving a dead end.
const NEEDS_KEYS = 'Walking around needs a keyboard';

export async function buildUI(app) {
  const root = document.getElementById('ui');
  root.textContent = '';
  const ui = { root };
  const touch = touchFirst();

  // ---- top bar: the three ways to use the yard
  const modeButtons = {};
  const modeGroup = el('div.group', {},
    (modeButtons.walk = el('button.btn', { text: 'Walk around', title: 'Walk through the yard at eye level', onclick: () => app.setMode('walk') })),
    (modeButtons.overview = el('button.btn', { text: 'See from above', title: 'Look at the whole yard and turn it around', onclick: () => app.setMode('overview') })),
    (modeButtons.edit = el('button.btn', { text: 'Change things', title: 'Move, add and remove things on a plan of the yard', disabled: !app.modes.edit,
      onclick: () => (tooSmallToEdit() ? ui.toast('Changing things needs a bigger screen: a tablet held sideways, or a computer.', 6000) : app.setMode('edit')) })),
  );
  ui.top = el('div.bar-top', {}, modeGroup);
  ui.modeButtons = modeButtons;
  root.append(ui.top);

  // ---- bottom: time of day
  const timeLabel = el('span.time', { text: clockLabel(app.hours) });
  const slider = el('input', { type: 'range', min: 6, max: 20.5, step: 0.25, value: app.hours, 'aria-label': 'Time of day',
    oninput: () => { app.setTime(Number(slider.value)); } });
  const quality = el('select', { 'aria-label': 'Picture quality', title: 'Picture quality. “Automatic” switches to simpler graphics if the computer struggles.',
    onchange: () => {
      app.setQuality(quality.value);
      // texture size is chosen when the page loads: say so when the new setting would use another size
      const later = app.preset.textures === app.loadedTextures ? '' : ` ${app.preset.name === 'low' ? 'Smaller' : 'Sharper'} textures follow the next time the page is loaded.`;
      ui.toast((quality.value === 'low' ? 'Simpler graphics: faster on slow computers.' : quality.value === 'high' ? 'Best graphics.' : 'Graphics adjust automatically.') + later, later ? 6000 : 3500);
    } },
    el('option', { value: 'auto', text: 'Automatic', selected: app.choice === 'auto' }),
    el('option', { value: 'high', text: 'Best', selected: app.choice === 'high' }),
    el('option', { value: 'low', text: 'Faster', selected: app.choice === 'low' }));
  const resetBtn = el('button.btn.small', { text: 'Back to start', title: 'Go back to the starting view', onclick: () => { app.mode?.reset?.(); app.mode?.fit?.(); } });
  ui.bottom = el('div.bar-bottom', {},
    el('div.group.sun', {}, el('span.label', { text: 'Sun' }), slider, timeLabel),
    el('div.group', {}, el('span.label', { text: 'Picture' }), quality),
    el('div.group', {}, resetBtn));
  root.append(ui.bottom);

  ui.hint = el('div.hint.hidden');
  ui.toastEl = el('div.toast.hidden');
  ui.fps = el('div.fps', { text: '' });
  root.append(ui.hint, ui.toastEl, ui.fps);
  if (DEMO) {
    // always on screen, never in the way: what this copy cannot do, and where the full one is. It sits in the
    // bottom bar, which wraps onto a second line when the window is too narrow for both.
    root.classList.add('demo');
    ui.bottom.append(el('div.demo-note', { role: 'note' }, el('b', { text: 'Demo' }), ' · changes are not saved · ',
      el('a', { href: SOURCE_URL, target: '_blank', rel: 'noopener', text: 'get the full version' })));
  }
  if (!new URLSearchParams(location.search).has('stats')) ui.fps.style.display = 'none';

  // a phone: one row of mode buttons, no file buttons (nothing to save without the plan editor), and the
  // hint and side panels kept clear of the bottom bar however many lines it takes
  const fitScreen = () => {
    const small = tooSmallToEdit();
    root.classList.toggle('compact', small);
    modeButtons.edit.classList.toggle('unavailable', small);
    modeButtons.edit.title = small ? 'Needs a bigger screen: a tablet held sideways, or a computer' : 'Move, add and remove things on a plan of the yard';
  };
  fitScreen();
  window.addEventListener('resize', fitScreen);
  new ResizeObserver(() => root.style.setProperty('--bottom-bar', `${ui.bottom.offsetHeight}px`)).observe(ui.bottom);

  let toastTimer = 0;
  ui.toast = (text, ms = 3500) => {
    ui.toastEl.textContent = text;
    ui.toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.toastEl.classList.add('hidden'), ms);
  };
  ui.setHint = (html) => { ui.hint.innerHTML = html || ''; ui.hint.classList.toggle('hidden', !html); };
  ui.setWalkHint = (locked) => {
    if (app.mode?.name !== 'walk') return;
    if (touch) return ui.setHint(`<b>Drag</b> to look around<br>${NEEDS_KEYS}: W A S D or the arrow keys`);
    ui.setHint(locked
      ? 'Move with <b>W A S D</b> or the <b>arrow keys</b> · hold <b>Shift</b> to go faster · press <b>Esc</b> to get your mouse back'
      : '<b>Click the picture</b> to look around with the mouse · move with <b>W A S D</b> or the <b>arrow keys</b>');
  };

  const refreshMode = (name) => {
    for (const [key, b] of Object.entries(modeButtons)) b.classList.toggle('on', key === name);
    if (name === 'walk') ui.setWalkHint(false);
    else if (name === 'overview') {
      ui.setHint(touch
        ? `<b>One finger</b> turns the yard · <b>pinch</b> to zoom · <b>two fingers</b> slide<br>${NEEDS_KEYS}`
        : '<b>Drag</b> to turn the yard · <b>scroll</b> to zoom · <b>right-drag</b> to slide');
    }
    else ui.setHint('');
  };
  app.on((name, data) => {
    if (name === 'mode') refreshMode(data);
    if (name === 'time') { timeLabel.textContent = clockLabel(data); slider.value = data; }
    if (name === 'fps') ui.fps.textContent = `${Math.round(data.fps)} fps · ${data.calls} draws · ${(data.triangles / 1000).toFixed(0)}k tris · ${app.preset.name}`;
    if (name === 'quality' && data.auto) ui.toast('Switched to faster, simpler graphics to keep things smooth. (Change it under “Picture”.)', 6000);
  });
  refreshMode(app.mode?.name);
  return ui;
}
