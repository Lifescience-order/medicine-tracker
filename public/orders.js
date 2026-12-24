// Drafts list, orders list, and the screen for one order.
import { $, $$, html, state, isOwner, api, busy, toast, dialog, showErrors, options, activeNames, staffWith, statusClass, showTime, phoneLinks } from '/core.js';
import { startReorder } from '/order-form.js';
import { OVERALL_STATUSES, PAYMENT_STATUSES, PACKAGE_STATUSES, DISPATCH_STATUSES, showDate, addDays, todayIndia, money, rupees, orderRef, averageDiscount, packText } from '/shared.js';
import { logCall } from '/calls.js';

const card = (o, link) => html`<a class="card ${statusClass(o.overall)}" href="${link}">
  <span class="line"><strong>${o.patient_name}</strong><span class="bill-amount">${rupees(o.bill_amount)}</span></span>
  <p>${orderRef(o.id)} · ${showDate(o.order_date)} · ${o.entered_by}${o.phone ? ' · ' + o.phone : ''}${o.invoice_no ? ` · Inv ${o.invoice_no}` : ''}</p>
  <span class="status ${statusClass(o.overall)}">${o.overall}</span>${o.email_status === 'failed' ? html` <span class="status fail">E-mail failed</span>` : ''}</a>`;

export async function draftsScreen(el) {
  let orders = [];
  const load = async () => {
    const page = await api('orders?status=Draft&offset=' + orders.length);
    orders = orders.concat(page.orders);
    el.innerHTML = String(html`${orders.length ? orders.map((o) => card(o, `#/edit/${o.id}`)) : html`<p class="empty">No drafts. Orders you save as Draft wait here until the patient agrees.</p>`}
      ${page.more ? html`<button id="more" class="wide">Show more</button>` : ''}`);
    if (page.more) $('#more', el).onclick = (e) => busy(e.target, load);
  };
  await load();
}

const filters = { q: '', status: '', from: '', to: '', staff: '' }; // remembered while the app is open

export async function ordersScreen(el) {
  const used = () => filters.status || filters.from || filters.to || filters.staff;
  el.innerHTML = String(html`<label>Search<input id="q" type="search" value="${filters.q}" placeholder="Patient, phone, ORD no. or invoice"></label>
    <details class="filters"${used() ? html` open` : ''}><summary>Filter</summary><div class="grid">
      <label>Status<select data-f="status">${options(OVERALL_STATUSES, filters.status, 'All')}</select></label>
      <label>Entered By<select data-f="staff">${options(state.staff.map((s) => s.name), filters.staff, 'All')}</select></label>
      <label>From<input data-f="from" type="date" value="${filters.from}"></label><label>To<input data-f="to" type="date" value="${filters.to}"></label></div>
      <button type="button" id="clear">Clear filters</button></details><div id="list"></div>`);
  let orders = [];
  let turn = 0;
  const load = async (more) => {
    const mine = ++turn;
    const before = more ? orders : [];
    const page = await api('orders?' + new URLSearchParams({ ...filters, offset: before.length }));
    if (mine !== turn) return;
    orders = before.concat(page.orders);
    $('#list', el).innerHTML = String(html`${orders.length ? orders.map((o) => card(o, `#/order/${o.id}`)) : html`<p class="empty">No orders found.</p>`}
      ${page.more ? html`<button id="more" class="wide">Show more</button>` : ''}`);
    if (page.more) $('#more', el).onclick = (e) => busy(e.target, () => load(true));
  };
  const reload = () => load().catch((e) => toast(e.message, true));
  let wait;
  $('#q', el).oninput = (e) => { filters.q = e.target.value; clearTimeout(wait); wait = setTimeout(reload, 350); };
  $$('[data-f]', el).forEach((f) => { f.onchange = () => { filters[f.dataset.f] = f.value; reload(); }; });
  $('#clear', el).onclick = () => { Object.assign(filters, { status: '', from: '', to: '', staff: '' }); $$('[data-f]', el).forEach((f) => { f.value = ''; }); reload(); };
  await load();
}

const facts = (rows) => html`<div class="scroll"><table class="facts">${rows.filter(([, v]) => v !== '' && v != null).map(([k, v]) => html`<tr><th>${k}</th><td>${v}</td></tr>`)}</table></div>`;

export async function orderScreen(el, id) {
  showOrder(el, await api(`orders/${id}`));
}

function showOrder(el, data) {
  const { order: o, lines, followups, history } = data;
  const id = o.id;
  const live = o.stage !== 'Draft';
  const again = async () => showOrder(el, await api(`orders/${id}`));
  const pick = (label, name, list, blank) => html`<label>${label}<select data-field="${name}">${options(list, o[name], blank)}</select></label>`;
  el.innerHTML = String(html`
    <div class="card ${statusClass(o.overall)}"><span class="line"><strong>${orderRef(id)} · ${o.patient_name}</strong><span class="bill-amount">${rupees(o.bill_amount)}</span></span>
      <p>${showDate(o.order_date)}</p><span class="status ${statusClass(o.overall)}">${o.overall}</span></div>
    ${o.phone ? html`<div class="row">${phoneLinks(o.phone)}</div>` : ''}
    ${o.email_status === 'failed' ? html`<div class="note fail"><b>Order saved but e-mail failed.</b> ${o.email_error}</div>` : ''}
    ${o.stage === 'Cancelled' ? html`<div class="note">Cancelled. Reason: ${o.cancel_reason || '-'}</div>` : ''}
    <div class="row">
      ${o.stage !== 'Cancelled' ? html`<a class="button" href="#/edit/${id}">Edit order</a>` : ''}
      ${o.stage === 'Confirmed' ? html`<button id="reorder">Create reorder</button>` : ''}
      ${live && o.email_kind ? html`<button id="resend">Resend e-mail</button>` : ''}
    </div>
    <h2>Medicines</h2>
    <div class="scroll"><table><tr><th>Medicine</th><th class="num">Strips</th><th class="num">Tabs</th><th class="num">Amount</th></tr>
      ${lines.map((l) => html`<tr><td>${l.medicine_name}<br><small>${[l.unit === 'tablets' ? 'ordered in tablets' : '', l.dosage, `${money(l.unit_price)}/strip`, l.disc_pct ? `${l.disc_pct}% off` : ''].filter(Boolean).join(' · ')}</small></td>
        <td class="num">${l.unit === 'tablets' ? packText(l.tablets, l.tablets_per_strip) : l.strips}</td><td class="num">${l.tablets ?? '-'}</td><td class="num">${money(l.line_amount)}</td></tr>`)}</table></div>
    <div class="sums"><div><span>Medicines Total</span><span>${money(o.medicines_total)}</span></div>
      <div><span>Total Discount (avg ${averageDiscount(o.medicines_total, o.discount_total).toFixed(2)}%)</span><span>${money(o.discount_total)}</span></div>
      <div><span>Delivery Charge</span><span>${money(o.delivery_charge)}</span></div><div><b>Bill Amount</b><b>${rupees(o.bill_amount)}</b></div></div>
    <h2>Details</h2>
    ${facts([['Address', o.address], ['Prescribed By', o.doctor], ['Entered By', o.entered_by], ['Received From', o.source], ['Special Instructions', o.instructions],
      ['Reorder After', o.reorder_days ? `${o.reorder_days} days (${showDate(addDays(o.order_date, o.reorder_days))})` : ''], ['Reorder Status', o.reorder_status]])}
    ${live ? html`<h2>Payment, packing and dispatch</h2><form id="tracking" novalidate>
      <label>Invoice No<input data-field="invoice_no" value="${o.invoice_no}" maxlength="60"></label>
      <div class="grid">${pick('Payment Status', 'payment_status', PAYMENT_STATUSES, null)}${pick('Payment Mode', 'payment_mode', activeNames(state.lists.payment_modes))}</div>
      ${pick('Payment Verified By', 'payment_verified_by', staffWith('verifier'))}
      <div class="grid">${pick('Package Status', 'package_status', PACKAGE_STATUSES, null)}${pick('Packed By', 'packed_by', staffWith('packer'))}
        ${pick('Dispatch Status', 'dispatch_status', DISPATCH_STATUSES, null)}${pick('Dispatched By', 'dispatched_by', staffWith('dispatcher'))}
        <label>Dispatch Date<input data-field="dispatch_date" type="date" value="${o.dispatch_date}"></label>${pick('Courier', 'courier', activeNames(state.lists.couriers))}</div>
      <label>Tracking No.<input data-field="tracking_no" value="${o.tracking_no}" maxlength="100"></label>
      ${pick('Refund Handled By', 'refund_handled_by', staffWith('refund'))}
      <label>Remarks<textarea data-field="remarks" maxlength="2000">${o.remarks}</textarea></label>
      <button class="main wide">Save tracking</button></form>` : ''}
    ${o.stage === 'Confirmed' ? html`<h2>Reorder calls</h2>${followups.map((f) => html`<div class="card"><b>${f.result}</b><p>${showTime(f.created_at)} · ${f.followup_by}</p>${f.notes ? html`<p>${f.notes}</p>` : ''}</div>`)}
      <button id="log" class="wide">Log a call</button>` : ''}
    <h2>History</h2><p><small>Last updated ${showTime(o.updated_at)} by ${o.updated_by}</small></p>
    <details><summary>All changes</summary>${facts(history.map((h) => [showTime(h.at), `${h.action} by ${h.user_email}${h.detail ? `\n${h.detail}` : ''}`]))}</details>
    <div class="row">${o.stage !== 'Cancelled' ? html`<button id="cancel" class="danger">Cancel order</button>` : ''}${isOwner() ? html`<button id="delete" class="danger">Delete order</button>` : ''}</div>`);

  const click = (name, work) => { const b = $('#' + name, el); if (b) b.onclick = () => busy(b, work); };
  click('reorder', () => startReorder(o));
  click('resend', async () => {
    const { email_error } = await api(`orders/${id}/email`, { body: {} });
    await again();
    toast(email_error ? `E-mail failed: ${email_error}` : 'E-mail sent', !!email_error);
  });
  click('log', async () => { if (await logCall(o)) await again(); });
  click('cancel', async () => {
    const answer = await dialog(html`<h2>Cancel ${orderRef(id)}?</h2><label>Reason *<textarea data-field="reason" maxlength="500"></textarea></label>
      <div class="row"><button data-close="">No, keep it</button><button id="yes" class="danger">Yes, cancel it</button></div>`, (box, close) => {
      $('#yes', box).onclick = (e) => busy(e.target, async () => {
        const reason = $('textarea', box).value.trim();
        if (!reason) { showErrors({ reason: 'Type the reason' }, box); return; }
        const result = await api(`orders/${id}/cancel`, { body: { reason } });
        close('done');
        toast(result.email_error ? 'Order cancelled but e-mail failed. Use Resend e-mail.' : 'Order cancelled', !!result.email_error);
      });
    });
    if (answer) await again();
  });
  click('delete', async () => {
    const answer = await dialog(html`<h2>Delete ${orderRef(id)} for ever?</h2><p>This removes the order, its medicines and its calls. It cannot be undone. To keep a record, use Cancel instead.</p>
      <div class="row"><button data-close="">No, keep it</button><button class="danger" data-close="yes">Delete for ever</button></div>`);
    if (answer !== 'yes') return;
    await api(`orders/${id}`, { method: 'DELETE' });
    toast(`${orderRef(id)} deleted`);
    location.hash = '#/orders';
  });

  const form = $('#tracking', el);
  if (!form) return;
  const field = (name) => $(`[data-field="${name}"]`, form);
  // Choosing "Dispatched" fills in today's date, which can still be changed.
  field('dispatch_status').onchange = (e) => { if (e.target.value === 'Dispatched' && !field('dispatch_date').value) field('dispatch_date').value = todayIndia(); };
  form.onsubmit = (event) => {
    event.preventDefault();
    busy($('button.main', form), async () => {
      showErrors({}, form);
      const values = Object.fromEntries($$('[data-field]', form).map((f) => [f.dataset.field, f.value]));
      try {
        const place = window.scrollY;
        showOrder(el, await api(`orders/${id}/tracking`, { body: { ...values, version: o.version } }));
        window.scrollTo(0, place);
        toast('Tracking saved');
      } catch (error) {
        if (error.code === 'STALE') await again();
        throw error;
      }
    });
  };
}
