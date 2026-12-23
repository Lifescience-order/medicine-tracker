// Starts the app and switches between screens.
import { $, $$, html, state, store, api, banner, toast, clearError } from '/core.js';
import { openForm } from '/order-form.js';
import { ordersScreen, draftsScreen, orderScreen } from '/orders.js';
import { callsScreen } from '/calls.js';
import { dashboardScreen } from '/dashboard.js';
import { moreScreen, settingsScreen } from '/settings.js';

const SCREENS = {
  new: ['New order', 'new', (el) => openForm(el, null)],
  edit: ['Edit order', 'orders', openForm],
  drafts: ['Drafts', 'drafts', draftsScreen],
  orders: ['Orders', 'orders', ordersScreen],
  order: ['Order', 'orders', orderScreen],
  calls: ['Reorder calls', 'calls', callsScreen],
  dashboard: ['Dashboard', 'more', dashboardScreen],
  more: ['More', 'more', moreScreen],
  settings: ['Settings', 'more', settingsScreen]
};

let visit = 0;
async function go() {
  const [name, id] = location.hash.slice(2).split('/');
  const [title, tab, draw] = SCREENS[name] || SCREENS.new;
  const mine = ++visit;
  if ($('#dialog').open) $('#dialog').close();
  document.body.classList.toggle('form-open', draw === SCREENS.new[2] || name === 'edit');
  $('#title').textContent = title;
  $$('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  // Each visit gets its own box, so a slow answer for an old screen can never overwrite the new one.
  const box = document.createElement('div');
  box.innerHTML = '<p class="empty">Loading…</p>';
  $('#screen').replaceChildren(box);
  window.scrollTo(0, 0);
  try { await draw(box, id); } catch (error) {
    if (mine !== visit) return;
    if (!error.message || error.name === 'TypeError') console.error(error.name);
    box.innerHTML = String(html`<p class="empty">${error.offline || error.status || error.login ? error.message : 'This screen could not open.'}</p><button class="wide">Try again</button>`);
    $('button', box).onclick = go;
  }
}

function useLists(data) {
  Object.assign(state, data, { ready: true });
  $('#who').textContent = state.me.name;
}

export async function refreshLists() {
  const data = await api('bootstrap');
  // A different person on this phone must not see the last person's unfinished order.
  const before = store.get('mt-lists');
  if (before && before.me.email !== data.me.email) store.keys().filter((k) => k.startsWith('mt-')).forEach(store.remove);
  store.set('mt-lists', data);
  useLists(data);
  banner('');
}

async function start() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
  try { await refreshLists(); } catch (error) {
    const saved = store.get('mt-lists');
    if (!error.offline || !saved) {
      if (!error.login) $('#screen').innerHTML = String(html`<p class="empty">${error.message}</p>`);
      return;
    }
    useLists(saved);
    banner(html`No signal. You can still fill an order; it stays on this phone until you save it.`);
  }
  window.addEventListener('hashchange', go);
  $('#toast').onclick = () => { $('#toast').hidden = true; };
  // Once a red field is corrected, its message goes away.
  for (const type of ['input', 'change']) document.addEventListener(type, (event) => clearError(event.target));
  window.addEventListener('online', () => refreshLists().then(() => toast('Back online. You can save your order now.')).catch(() => {}));
  window.addEventListener('offline', () => banner(html`No signal. You can still fill an order; it stays on this phone until you save it.`));
  go();
}
start();
