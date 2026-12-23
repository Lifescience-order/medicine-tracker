// Small helpers used by every screen.
import { showDate } from '/shared.js';

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

// html`...` makes page text safe: anything typed by a person is shown as plain text, never run as code.
class Safe { constructor(text) { this.text = text; } toString() { return this.text; } }
const escapeText = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const toSafe = (value) => (value instanceof Safe ? value.text : Array.isArray(value) ? value.map(toSafe).join('') : value === false || value == null ? '' : escapeText(value));
export const html = (parts, ...values) => new Safe(parts.reduce((all, part, i) => all + toSafe(values[i - 1]) + part));

export const state = { me: null, staff: [], medicines: [], lists: {}, settings: {}, ready: false };
export const isOwner = () => state.me?.role === 'owner';

/* ---------- Phone storage ---------- */
export const store = {
  get(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* nothing to remove */ } },
  keys() { try { return Object.keys(localStorage); } catch { return []; } }
};

/* ---------- Messages ---------- */
let toastTimer;
export function toast(message, bad = false) {
  const box = $('#toast');
  box.textContent = message;
  box.className = bad ? 'bad-news' : '';
  box.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, bad ? 7000 : 4000);
}
export function banner(content) {
  $('#banner').innerHTML = content ? String(content) : '';
  $('#banner').hidden = !content;
}

// Shows a window with buttons. onOpen(box, close) can wire up fields. Resolves with the closing value.
export function dialog(content, onOpen) {
  return new Promise((resolve) => {
    const box = $('#dialog');
    let answer = null;
    const close = (value) => { answer = value; box.close(); };
    box.innerHTML = String(content);
    box.onclose = () => { box.innerHTML = ''; resolve(answer); };
    $$('[data-close]', box).forEach((b) => { b.onclick = () => close(b.dataset.close || null); });
    if (onOpen) onOpen(box, close);
    box.showModal();
    box.scrollTop = 0;
  });
}
export const ask = (question, yes = 'Yes', no = 'No') => dialog(html`<h2>${question}</h2>
  <div class="row"><button data-close="">${no}</button><button class="main" data-close="yes">${yes}</button></div>`).then((a) => a === 'yes');

/* ---------- Talking to the server ---------- */
export class ApiError extends Error {
  constructor(message, data = {}) { super(message); Object.assign(this, data); }
}
const needLogin = () => banner(html`Please log in again. Your unfinished order is safe on this phone. <button id="login-again">Log in</button>`);

export async function api(path, options = {}) {
  let response;
  try {
    response = await fetch('/api/' + path, {
      method: options.method || (options.body ? 'POST' : 'GET'),
      headers: { 'X-App': '1', 'X-Requested-With': 'XMLHttpRequest', ...(options.body ? { 'Content-Type': 'application/json' } : {}) },
      body: options.body ? JSON.stringify(options.body) : undefined,
      redirect: 'manual', credentials: 'same-origin', signal: AbortSignal.timeout(30000)
    });
  } catch {
    throw new ApiError('No signal. Nothing was lost, please try again when you are back online.', { offline: true });
  }
  if (response.type === 'opaqueredirect' || response.status === 401) {
    needLogin();
    $('#login-again').onclick = () => location.reload();
    throw new ApiError('Please log in again', { login: true });
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new ApiError(data?.error || 'The server did not answer. Please try again.', { status: response.status, ...data });
  return data;
}

// Runs a button's work once at a time and shows any problem.
export async function busy(button, work) {
  if (button.disabled) return;
  button.disabled = true;
  try { await work(); } catch (error) {
    if (!(error instanceof ApiError)) console.error(error.name);
    toast(error instanceof ApiError ? error.message : 'Something went wrong on this screen. Please try again.', true);
    if (error.fields) showErrors(error.fields);
  } finally { button.disabled = false; }
}

// Shows red messages next to fields marked with data-field="...".
export function showErrors(errors, root = document) {
  $$('.error[data-made]', root).forEach((e) => e.remove());
  $$('.bad', root).forEach((e) => e.classList.remove('bad'));
  let first = null;
  for (const [name, message] of Object.entries(errors || {})) {
    const field = $(`[data-field="${name}"]`, root);
    if (!field) { toast(message, true); continue; }
    field.classList.add('bad');
    const note = document.createElement('span');
    note.className = 'error';
    note.dataset.made = '1';
    note.textContent = message;
    (field.closest('.combo') || field).after(note);
    if (!first || field.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING) first = field;
  }
  if (first) { first.scrollIntoView({ block: 'center' }); if (first.matches('input,select,textarea')) first.focus({ preventScroll: true }); }
}

export function clearError(field) {
  if (!field.classList.contains('bad')) return;
  field.classList.remove('bad');
  const note = (field.closest('.combo') || field).nextElementSibling;
  if (note?.dataset.made) note.remove();
}

/* ---------- Pieces used on many screens ---------- */
// A dropdown. Keeps an old value visible even if it was later removed from the list.
export function options(names, selected, blank = 'Select') {
  const all = selected && !names.includes(selected) ? [selected, ...names] : names;
  return [blank === null ? '' : html`<option value="">${blank}</option>`, ...all.map((n) => html`<option value="${n}"${n === selected ? new Safe(' selected') : ''}>${n}</option>`)];
}
export const activeNames = (list) => (list || []).filter((x) => x.active).map((x) => x.name);
export const staffWith = (job) => state.staff.filter((s) => s.active && (!job || s.jobs.split(',').includes(job))).map((s) => s.name);

export function statusClass(overall) {
  return { Draft: 'draft', Cancelled: 'cancelled', Delivered: 'delivered', Overdue: 'overdue', 'Due - Call Now': 'due', 'Refund Requested': 'refund', Refunded: 'refund', 'Payment Failed': 'fail', Returned: 'fail' }[overall] || '';
}
export const showTime = (iso) => (iso ? `${showDate(new Date(Date.parse(iso) + 5.5 * 3600 * 1000).toISOString())}, ${new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })}` : '');
export const phoneLinks = (phone) => (/^\d{10}$/.test(phone) ? html`<a class="button" href="tel:+91${phone}">Call ${phone}</a><a class="button" href="https://wa.me/91${phone}" target="_blank" rel="noopener">WhatsApp</a>` : phone);

// Turns a text field into a searchable list. find(text) returns [{value, label, note}].
// fromListOnly: Enter picks the first match. Otherwise Enter keeps the typed text.
export function combo(input, find, onPick, fromListOnly = false) {
  const list = document.createElement('div');
  list.className = 'options';
  list.hidden = true;
  input.autocomplete = 'off';
  input.after(list);
  let items = [];
  let on = -1;
  let turn = 0;
  const hide = () => { turn++; list.hidden = true; };
  const choose = (item) => { input.value = item.value; hide(); onPick(item); };
  const show = async () => {
    const mine = ++turn;
    const found = await find(input.value.trim());
    if (mine !== turn || document.activeElement !== input) return;
    items = found;
    on = -1;
    list.innerHTML = items.map((i, n) => String(html`<div data-n="${n}">${i.label ?? i.value}${i.note ? html`<small>${i.note}</small>` : ''}</div>`)).join('');
    list.hidden = !items.length;
  };
  list.onpointerdown = (event) => event.preventDefault(); // keeps the keyboard focus while tapping
  list.onclick = (event) => { event.preventDefault(); const row = event.target.closest('[data-n]'); if (row) choose(items[row.dataset.n]); };
  input.addEventListener('focus', () => { input.select(); show(); });
  input.addEventListener('input', show);
  input.addEventListener('blur', hide);
  input.addEventListener('keydown', (event) => {
    if (list.hidden) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      on = (on + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      $$('div', list).forEach((d, n) => { d.classList.toggle('on', n === on); if (n === on) d.scrollIntoView({ block: 'nearest' }); });
    } else if (event.key === 'Enter') { event.preventDefault(); if (on >= 0 || fromListOnly) choose(items[Math.max(on, 0)]); else hide(); } else if (event.key === 'Escape') hide();
  });
}
// Every typed word must appear somewhere in the name. Names that start with the text come first.
export function search(names, text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return names.filter((n) => words.every((w) => n.toLowerCase().includes(w)))
    .sort((a, b) => b.toLowerCase().startsWith(text.toLowerCase()) - a.toLowerCase().startsWith(text.toLowerCase()));
}
