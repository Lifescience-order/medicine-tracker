// More menu, and the owner's Settings screens.
import { $, $$, html, state, store, isOwner, api, ApiError, busy, toast, dialog, ask } from '/core.js';
import { refreshLists } from '/app.js';
import { JOBS, money, isDate, showDate } from '/shared.js';

const LISTS = { dosage_patterns: 'Dosage patterns', doctors: 'Prescribing doctors', sources: 'Order received from', couriers: 'Couriers', payment_modes: 'Payment modes' };

export async function moreScreen(el) {
  el.innerHTML = String(html`<div class="menu"><a class="button main" href="#/dashboard">Dashboard</a>
    ${isOwner() ? html`<h2>Lists</h2><a class="button" href="#/settings/medicines">Medicines and prices</a><a class="button" href="#/settings/staff">Staff and jobs</a>
      ${Object.entries(LISTS).map(([k, n]) => html`<a class="button" href="#/settings/${k}">${n}</a>`)}
      <h2>Owner</h2><a class="button" href="#/settings/general">E-mail and reorder days</a><a class="button" href="#/settings/export">Export and backup</a>
      <a class="button" href="#/settings/import">Import from CSV</a><a class="button" href="#/settings/privacy">Delete a patient's data</a>` : ''}
    <h2>This phone</h2><p style="margin-bottom:10px">Logged in as ${state.me.email}</p><button id="logout">Log out</button>${isOwner() ? html`<button id="logout-all" class="danger">Lost phone: log out all phones</button>` : ''}</div>`);
  if (isOwner()) $('#logout-all', el).onclick = (event) => busy(event.target, async () => {
    if (!(await ask('Log out everyone on every phone, including you? Each person signs in again with Google.', 'Log out all', 'Stay'))) return;
    await api('logout-all', { body: {} });
    location.href = '/login';
  });
  $('#logout', el).onclick = async () => {
    const waiting = store.keys().some((k) => k.startsWith('mt-form-') && store.get(k)?.touched);
    if (waiting && !(await ask('An unfinished order on this phone will be removed. Log out?', 'Log out', 'Stay'))) return;
    store.keys().filter((k) => k.startsWith('mt-')).forEach(store.remove);
    await fetch('/auth/logout', { method: 'POST', headers: { 'X-App': '1' } }).catch(() => {});
    location.href = '/login';
  };
}

export async function settingsScreen(el, page) {
  if (!isOwner()) throw new ApiError('Only the owner can open Settings', { status: 403 });
  if (LISTS[page]) return simpleList(el, page);
  const open = { medicines, staff, general, export: exportPage, import: importPage, privacy }[page];
  if (!open) { location.hash = '#/more'; return; }
  await open(el);
}

const tick = (name, label, on) => html`<label class="tick"><input type="checkbox" name="${name}"${on ? html` checked` : ''}> ${label}</label>`;
const saveBar = html`<p class="error" id="problem" role="alert"></p><div class="row"><button type="button" data-close="">Close</button><button class="main">Save</button></div>`;

// Opens a small form. collect(form) returns the data to send to the server path.
async function editBox(title, fields, path, collect) {
  const saved = await dialog(html`<h2>${title}</h2><form novalidate>${fields}${saveBar}</form>`, (box, close) => {
    const form = $('form', box);
    form.onsubmit = (event) => {
      event.preventDefault();
      busy($('button.main', form), async () => {
        try { await api(path, { body: collect(form.elements) }); } catch (error) { $('#problem', box).textContent = error.message; throw error; }
        close('saved');
      });
    };
  });
  if (!saved) return false;
  await refreshLists();
  toast('Saved');
  return true;
}

function listPage(el, items, row, edit, addName, intro = '') {
  el.innerHTML = String(html`${intro}<button id="add" class="main wide">+ Add ${addName}</button><label style="margin-top:14px">Search<input id="find" type="search"></label><div id="rows"></div>`);
  const draw = () => {
    const text = $('#find', el).value.toLowerCase();
    const shown = items().filter((x) => x.name.toLowerCase().includes(text));
    $('#rows', el).innerHTML = String(html`${shown.map((x) => html`<button class="card" style="width:100%;text-align:left" data-id="${x.id}">${row(x)}${x.active ? '' : html` <span class="status cancelled">Not active</span>`}</button>`)}`);
    $$('[data-id]', el).forEach((b) => { b.onclick = async () => { if (await edit(items().find((x) => x.id === Number(b.dataset.id)))) draw(); }; });
  };
  $('#find', el).oninput = draw;
  $('#add', el).onclick = async () => { if (await edit({ active: 1 })) draw(); };
  draw();
}

function simpleList(el, table) {
  $('#title').textContent = LISTS[table];
  listPage(el, () => state.lists[table], (x) => x.name, (x) => editBox(x.id ? 'Change' : 'Add',
    html`<label>Name<input name="name" value="${x.name}" maxlength="200"></label>${tick('active', 'Active (show in dropdowns)', x.active)}`,
    `lists/${table}`, (f) => ({ id: x.id, name: f.name.value, active: f.active.checked })), 'new');
}

function medicines(el) {
  $('#title').textContent = 'Medicines and prices';
  listPage(el, () => state.medicines, (m) => html`<strong>${m.name}</strong><p>${m.type} · ${money(m.price)} · ${m.tablets_per_strip ? `${m.tablets_per_strip} per strip` : 'no tablet count'}</p>`,
    (m) => editBox(m.id ? 'Change medicine' : 'Add medicine', html`<label>Medicine Name<input name="name" value="${m.name}" maxlength="200"></label>
      <div class="grid"><label>Type<input name="type" value="${m.type ?? 'TAB'}" maxlength="30"></label><label>Price per Strip / Unit (₹)<input name="price" type="number" inputmode="decimal" min="0" step="any" value="${m.price}"></label>
      <label>Tablets per Strip<input name="tabs" type="number" inputmode="decimal" min="0" step="any" value="${m.tablets_per_strip}"></label></div>${tick('active', 'Active (can be sold)', m.active)}
      <p><small>A new price is used on new orders only. Old orders keep their price.</small></p>`,
    'medicines', (f) => ({ id: m.id, name: f.name.value, type: f.type.value, price: f.price.value, tablets_per_strip: f.tabs.value, active: f.active.checked })), 'medicine');
}

function staff(el) {
  $('#title').textContent = 'Staff and jobs';
  listPage(el, () => state.staff, (s) => html`<strong>${s.name}</strong><p>${s.email || 'No e-mail yet, cannot log in'} · ${s.role === 'owner' ? 'Owner' : 'Staff'}</p><p>${s.jobs.split(',').filter(Boolean).map((j) => JOBS[j]).join(', ') || 'No jobs'}</p>`,
    (s) => editBox(s.id ? 'Change staff' : 'Add staff', html`<label>Name<input name="name" value="${s.name}" maxlength="200"></label><label>Google e-mail for login<input name="email" type="email" value="${s.email}" maxlength="200"></label>
      <label>Role<select name="role"><option value="staff">Staff</option><option value="owner"${s.role === 'owner' ? html` selected` : ''}>Owner</option></select></label>
      <b>Jobs</b>${Object.entries(JOBS).map(([k, n]) => tick(k, n, (s.jobs || '').split(',').includes(k)))}<hr>${tick('active', 'Active (can log in)', s.active)}`,
    'staff', (f) => ({ id: s.id, name: f.name.value, email: f.email.value, role: f.role.value, active: f.active.checked, jobs: Object.keys(JOBS).filter((k) => f[k].checked) })), 'staff member',
    html`<div class="note">Each person signs in with the Google account that has this e-mail, spelled exactly the same. Untick Active to stop someone at once.</div>`);
}

function general(el) {
  $('#title').textContent = 'E-mail and reorder days';
  const s = state.settings;
  const to = (s.email_to || '').split(',');
  el.innerHTML = String(html`<form novalidate><label>Call patient this many days before the reorder date<input name="days" type="number" inputmode="numeric" min="0" max="60" value="${s.call_days_before}"></label>
    <h2>Send order e-mails to</h2>${[0, 1, 2, 3, 4].map((i) => html`<label>Address ${i + 1}<input name="to" type="email" value="${to[i]}"></label>`)}
    <h2>Sender</h2><label>Send from<input name="from" type="email" value="${s.email_from}"></label>
    <p class="note">onboarding@resend.dev can only send to the address you used to sign up at Resend. To send to anyone else, verify your own domain at Resend and type an address on that domain here.</p>
    <button class="main wide">Save</button></form><button id="test" class="wide" style="margin-top:10px">Send test e-mail</button>`);
  const f = $('form', el);
  f.onsubmit = (event) => {
    event.preventDefault();
    busy($('button.main', f), async () => {
      await api('settings', { body: { call_days_before: f.elements.days.value, email_to: [...f.elements.to].map((i) => i.value), email_from: f.elements.from.value } });
      await refreshLists();
      toast('Saved');
    });
  };
  $('#test', el).onclick = (e) => busy(e.target, async () => {
    const { email_error } = await api('test-email', { body: {} });
    toast(email_error ? `E-mail failed: ${email_error}` : 'Test e-mail sent. Check the inbox and Spam.', !!email_error);
  });
}

function exportPage(el) {
  $('#title').textContent = 'Export and backup';
  el.innerHTML = String(html`<div class="menu"><h2>Open in Excel</h2><a class="button" href="/api/export/orders" download>Orders</a><a class="button" href="/api/export/lines" download>Order Lines (Sales Log)</a><a class="button" href="/api/export/followups" download>Follow-ups</a>
    <h2>Weekly backup</h2><p class="note">Do this once a week and keep the file somewhere private. It holds everything, including patient details.</p><a class="button main" href="/api/export/backup" download>Download full backup</a></div>`);
}

function privacy(el) {
  $('#title').textContent = "Delete a patient's data";
  el.innerHTML = String(html`<p class="note warn">This removes every order, medicine line and call for one patient. It cannot be undone from the app. E-mails already sent and backup files you saved must be deleted separately.</p>
    <label>Patient Name<input id="name"></label><label>Phone <small>(exactly as on the orders, blank if none)</small><input id="phone" type="tel"></label><button id="find" class="danger wide">Find orders</button>`);
  $('#find', el).onclick = (e) => busy(e.target, async () => {
    const who = { patient_name: $('#name', el).value, phone: $('#phone', el).value.trim() };
    const { orders } = await api('patient-data', { body: who });
    if (!orders) { toast('No orders with exactly this name and phone', true); return; }
    if (!(await ask(`Delete ${orders} order${orders === 1 ? '' : 's'} of ${who.patient_name}${who.phone ? ', ' + who.phone : ', no phone'} for ever?`, 'Delete for ever', 'Keep'))) return;
    const { deleted } = await api('patient-data', { body: { ...who, delete: true } });
    toast(`${deleted} order${deleted === 1 ? '' : 's'} deleted`);
  });
}

/* ---------- Import ---------- */

export function readCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((v) => v.trim().replace(/^'(?=[=+\-@])/, '')));
}

// Finds the heading row, then returns one object per row. columns: { field: ['start of heading', ...] }
export function readTable(rows, columns, needed) {
  const find = (row) => Object.fromEntries(Object.entries(columns).map(([field, starts]) => {
    for (const s of starts) { const i = row.findIndex((h) => h.toLowerCase().startsWith(s)); if (i >= 0) return [field, i]; }
    return [field, -1];
  }));
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const at = find(rows[r]);
    if (needed.every((f) => at[f] >= 0)) {
      return rows.slice(r + 1).map((row) => Object.fromEntries(Object.entries(at).filter(([, i]) => i >= 0).map(([f, i]) => [f, row[i] ?? ''])));
    }
  }
  return null;
}

const number = (text) => { const t = String(text ?? '').replace(/[₹,%\s]/g, ''); return t === '' ? '' : Number(t); };
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// Understands 05-Dec-2026, 2026-12-05 and 05/12/2026 (day first, as in India).
export function readDate(text) {
  const t = String(text || '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  let parts = m && [m[1], m[2], m[3]];
  if (!parts && (m = /^(\d{1,2})[-\s/]([a-z]{3})[a-z]*[-\s/](\d{4})/i.exec(t))) parts = [m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, m[1]];
  if (!parts && (m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})/.exec(t))) parts = [m[3], m[2], m[1]];
  if (!parts) return '';
  const iso = `${parts[0]}-${String(parts[1]).padStart(2, '0')}-${String(parts[2]).padStart(2, '0')}`;
  return isDate(iso) ? iso : '';
}
const refNumber = (text) => { const m = /^(?:ord-?)?0*(\d+)$/i.exec(String(text || '').trim()); return m ? Number(m[1]) : text; };

const MEDICINE_COLUMNS = { name: ['medicine name', 'medicine', 'name'], type: ['type'], price: ['price per strip', 'price', 'unit price'], tablets_per_strip: ['tablets per strip'], active: ['active'] };
const ORDER_COLUMNS = {
  id: ['order ref'], invoice_no: ['invoice no'], doctor: ['prescribed by'], order_date: ['date'], patient_name: ['patient name', 'patient'], phone: ['phone'], address: ['address'],
  bill_amount: ['bill amount'], entered_by: ['entered by'], instructions: ['special instructions'], discount_total: ['discount'], stage: ['order stage'], delivery_charge: ['delivery charge'],
  payment_status: ['payment status'], payment_mode: ['payment mode'], payment_verified_by: ['payment verified'], package_status: ['package status'], packed_by: ['packed by'],
  dispatch_status: ['dispatch status'], dispatched_by: ['dispatched by'], dispatch_date: ['dispatch date'], courier: ['courier'], tracking_no: ['tracking no'], refund_handled_by: ['refund handled'],
  remarks: ['remarks'], source: ['order received from'], reorder_days: ['reorder after'], followup_result: ['follow-up result'], followup_by: ['follow-up by'], followup_notes: ['follow-up notes']
};
const LINE_COLUMNS = { ref: ['order ref'], medicine: ['medicine'], strips: ['qty (strips', 'strips'], dosage: ['dosage'], unit_price: ['unit price'], disc_pct: ['discount %', 'disc %'], line_amount: ['line total'], tablets: ['qty (tablets', 'tablets'], unit: ['ordered in'] };

export function medicinesFromCsv(text) {
  const table = readTable(readCsv(text), MEDICINE_COLUMNS, ['name', 'price']);
  if (!table) throw new ApiError('This file needs the headings Medicine Name and Price per Strip');
  return table.filter((m) => m.name).map((m) => ({ ...m, price: number(m.price), tablets_per_strip: number(m.tablets_per_strip), active: 'active' in m ? !/^(no|n|0|false|inactive)$/i.test(m.active) : undefined }));
}
export function ordersFromCsv(orderText, lineText) {
  const orders = readTable(readCsv(orderText), ORDER_COLUMNS, ['id', 'order_date', 'patient_name', 'bill_amount']);
  if (!orders) throw new ApiError('The first file must be the Order Tracking sheet (headings Order Ref, Date, Patient Name, Bill Amount)');
  const lines = readTable(readCsv(lineText), LINE_COLUMNS, ['ref', 'medicine', 'strips', 'unit_price']);
  if (!lines) throw new ApiError('The second file must be the Sales Log sheet (headings Order Ref, Medicine, Qty (Strips), Unit Price)');
  const byRef = new Map();
  for (const l of lines) {
    if (!l.medicine || !l.ref) continue;
    const ref = refNumber(l.ref);
    if (!byRef.has(ref)) byRef.set(ref, []);
    byRef.get(ref).push({ ...l, strips: number(l.strips), unit_price: number(l.unit_price), disc_pct: number(l.disc_pct), line_amount: number(l.line_amount), tablets: number(l.tablets), unit: /^tab/i.test(l.unit || '') ? 'tablets' : 'strips' });
  }
  return orders.filter((o) => o.id && o.patient_name).map((o) => {
    const id = refNumber(o.id);
    return { ...o, id, order_date: readDate(o.order_date), dispatch_date: readDate(o.dispatch_date), bill_amount: number(o.bill_amount), discount_total: number(o.discount_total),
      delivery_charge: number(o.delivery_charge), reorder_days: number(o.reorder_days), lines: byRef.get(id) || [] };
  });
}

function importPage(el) {
  $('#title').textContent = 'Import from CSV';
  el.innerHTML = String(html`<h2>Medicines</h2><p>Headings: Medicine Name, Type, Price per Strip, Tablets per Strip. A medicine already in the app gets the new price.</p>
    <label>Medicine List file<input id="med" type="file" accept=".csv,text/csv"></label><button id="go-med" class="main wide">Import medicines</button>
    <h2>Old orders</h2><p>In your old workbook, save the Order Tracking sheet and the Sales Log sheet as two CSV files. Orders already in the app are skipped. No e-mails are sent.</p>
    <label>Order Tracking file<input id="ord" type="file" accept=".csv,text/csv"></label><label>Sales Log file<input id="log" type="file" accept=".csv,text/csv"></label>
    <button id="go-ord" class="main wide">Check old orders</button><div id="result" style="margin-top:14px"></div>`);
  const file = async (id, name) => { const f = $(id, el).files[0]; if (!f) throw new ApiError(`Choose the ${name} file first`); return f.text(); };
  $('#go-med', el).onclick = (e) => busy(e.target, async () => {
    const items = medicinesFromCsv(await file('#med', 'Medicine List'));
    if (!(await ask(`Import ${items.length} medicines?`, 'Import'))) return;
    const { imported } = await api('import/medicines', { body: { items } });
    await refreshLists();
    toast(`${imported} medicines imported`);
  });
  $('#go-ord', el).onclick = (e) => busy(e.target, async () => {
    const orders = ordersFromCsv(await file('#ord', 'Order Tracking'), await file('#log', 'Sales Log'));
    if (!orders.length) throw new ApiError('No orders were found in the Order Tracking file');
    const good = orders.filter((o) => o.order_date).map((o) => o.order_date).sort();
    const without = orders.filter((o) => !o.lines.length).length;
    if (!(await ask(`Import ${orders.length} orders dated ${showDate(good[0]) || '?'} to ${showDate(good.at(-1)) || '?'}?${without ? ` ${without} have no medicines in the Sales Log.` : ''}`, 'Import'))) return;
    let imported = 0;
    const skipped = [];
    for (let i = 0; i < orders.length; i += 50) {
      const part = await api('import/orders', { body: { items: orders.slice(i, i + 50) } });
      imported += part.imported;
      skipped.push(...part.skipped);
      $('#result', el).innerHTML = String(html`<div class="note"><b>${imported} orders imported.</b>${skipped.length ? html` ${skipped.length} skipped:<br>${skipped.map((s) => html`${s}<br>`)}` : ''}</div>`);
    }
  });
}
