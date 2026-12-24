// The order entry screen.
import { $, $$, html, state, store, api, ApiError, busy, toast, dialog, ask, showErrors, options, activeNames, staffWith, combo, search } from '/core.js';
import { refreshLists } from '/app.js';
import { checkOrder, orderTotals, lineAmount, tabletsFor, stripsOf, packText, quantityText, isBlank, isEmptyLine, todayIndia, showDate, addDays, money, rupees, orderRef } from '/shared.js';

const NEW_KEY = 'mt-form-new';
const editKey = (id) => `mt-form-${id}`;
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const emptyLine = (unit = 'strips') => ({ medicine: '', unit, strips: '', tablets: '', dosage: '', disc_pct: '' });
const lineFromSaved = (l) => ({ medicine: l.medicine_name, unit: l.unit === 'tablets' ? 'tablets' : 'strips', strips: l.unit === 'tablets' ? '' : l.strips,
  tablets: l.unit === 'tablets' ? l.tablets : '', dosage: l.dosage, disc_pct: l.disc_pct || '' });
const HEADER = ['patient_name', 'order_date', 'phone', 'entered_by', 'address', 'reorder_days', 'doctor', 'source', 'instructions', 'delivery_charge'];

function blankForm() {
  const canSell = staffWith('sales').includes(state.me.name);
  return { client_id: uid(), id: null, stage: 'New', old_prices: {}, patient_name: '', order_date: todayIndia(), phone: '', entered_by: canSell ? state.me.name : '',
    address: '', reorder_days: '', doctor: '', source: '', instructions: '', delivery_charge: '', lines: [emptyLine()], touched: false };
}
const formFromOrder = (order, lines) => ({
  id: order.id, version: order.version, stage: order.stage, touched: false,
  old_prices: Object.fromEntries(lines.map((l) => [l.medicine_name.toLowerCase(), { name: l.medicine_name, price: l.unit_price, tablets_per_strip: l.tablets_per_strip }])),
  ...Object.fromEntries(HEADER.map((k) => [k, order[k] ?? ''])),
  lines: lines.length ? lines.map(lineFromSaved) : [emptyLine()]
});

// Used by 'Repeat last order' and 'Create reorder'. Medicines no longer sold are left out.
function copyLines(lines) {
  const sold = new Set(activeNames(state.medicines).map((n) => n.toLowerCase()));
  const kept = lines.filter((l) => sold.has(l.medicine_name.toLowerCase()));
  const lost = lines.filter((l) => !kept.includes(l)).map((l) => l.medicine_name);
  return { lost, lines: kept.length ? kept.map(lineFromSaved) : [emptyLine()] };
}
const lostNote = (lost) => (lost.length ? ` Not in the medicine list any more: ${lost.join(', ')}.` : '');

export async function startReorder(order) {
  const last = await api(`last-order?name=${encodeURIComponent(order.patient_name)}&phone=${encodeURIComponent(order.phone)}`);
  if (!last.order) throw new ApiError('No earlier confirmed order was found');
  const waiting = store.get(NEW_KEY);
  if (waiting?.touched && !(await ask(`You have an unfinished new order${waiting.patient_name ? ' for ' + waiting.patient_name : ''}. Replace it?`, 'Replace it', 'Keep it'))) return;
  const copied = copyLines(last.lines);
  const o = last.order;
  store.set(NEW_KEY, { ...blankForm(), patient_name: o.patient_name, phone: o.phone, address: o.address, doctor: o.doctor, source: o.source, reorder_days: o.reorder_days ?? '', lines: copied.lines, touched: true });
  if (location.hash === '#/new') location.reload(); else location.hash = '#/new';
  toast('Last medicines copied. Please check them.' + lostNote(copied.lost));
}

export async function openForm(el, id) {
  const key = id ? editKey(id) : NEW_KEY;
  let saved = store.get(key);
  let form;
  if (id) {
    try {
      const { order, lines } = await api(`orders/${id}`);
      if (order.stage === 'Cancelled') { store.remove(key); location.hash = `#/order/${id}`; return; }
      if (saved?.touched && saved.version !== order.version) { store.remove(key); saved = null; toast('This order was changed by someone else, so your unfinished changes were dropped.', true); }
      form = saved?.touched ? saved : formFromOrder(order, lines);
    } catch (error) {
      if (!error.offline || !saved) throw error;
      form = saved;
    }
  } else {
    form = saved || blankForm();
    if (!form.touched) form = blankForm();
  }
  draw(el, form, key);
}

function draw(el, form, key) {
  const confirmed = form.stage === 'Confirmed';
  const restored = form.touched;
  const keep = () => { form.touched = true; if (!store.set(key, form)) toast('This phone could not store the unfinished order. Save it as a draft soon.', true); };
  const medicine = (name) => { const k = String(name || '').trim().toLowerCase(); return form.old_prices[k] || state.medicines.find((m) => m.active && m.name.toLowerCase() === k); };

  el.innerHTML = String(html`
    ${form.id ? html`<div class="note ${form.stage === 'Draft' ? 'warn' : ''}"><b>${orderRef(form.id)}</b> · ${form.stage === 'Draft' ? 'Draft, not confirmed yet' : 'Already confirmed. Saving sends an UPDATED e-mail.'}</div>` : ''}
    ${restored ? html`<div class="note">Your unfinished ${form.id ? 'changes were' : 'order was'} kept. <button type="button" id="clear">${form.id ? 'Drop changes' : 'Start again'}</button></div>` : ''}
    <form novalidate>
      <label>Patient Name *<span class="combo"><input data-field="patient_name" value="${form.patient_name}" autocapitalize="words" maxlength="200"></span></label>
      <label>Phone <small>(optional)</small><span class="combo"><input data-field="phone" type="tel" inputmode="tel" value="${form.phone}" maxlength="20"></span></label>
      <button type="button" id="repeat" class="wide">Repeat last order</button>
      <div class="grid" style="margin-top:14px">
        <label>Date *<input data-field="order_date" type="date" value="${form.order_date}"></label>
        <label>Reorder After (days)*<input data-field="reorder_days" type="number" inputmode="numeric" min="1" max="365" step="1" value="${form.reorder_days}"><small id="next"></small></label>
        <label>Entered By *<select data-field="entered_by">${options(staffWith('sales'), form.entered_by)}</select></label>
        <label>Received From<select data-field="source">${options(activeNames(state.lists.sources), form.source)}</select></label>
      </div>
      <label>Prescribed By <small>(pick, or type a new doctor)</small><span class="combo"><input data-field="doctor" value="${form.doctor}" maxlength="200"></span></label>
      <label>Address <small>(optional)</small><textarea data-field="address" maxlength="1000">${form.address}</textarea></label>
      <h2>Medicines</h2>
      <div id="lines"></div>
      <div data-field="lines"></div>
      <button type="button" id="add" class="wide">+ Add medicine</button>
      <div class="grid" style="margin-top:20px">
        <label>Delivery Charge (₹)<input data-field="delivery_charge" type="number" inputmode="decimal" min="0" step="any" value="${form.delivery_charge}"></label>
      </div>
      <label>Special Instructions<textarea data-field="instructions" maxlength="2000">${form.instructions}</textarea></label>
      <div class="sums" id="sums"></div>
    </form>
    <div class="bill"><div><div class="amount"><span>Bill Amount</span><b id="bill"></b></div>
      <div class="two">${confirmed ? '' : html`<button id="draft">SAVE AS DRAFT</button>`}<button id="confirm" class="go">${confirmed ? 'SAVE CHANGES' : 'CONFIRM ORDER'}</button></div></div></div>`);

  const pricedLines = () => form.lines.filter((l) => medicine(l.medicine) && stripsOf(l, medicine(l.medicine).tablets_per_strip) > 0)
    .map((l) => ({ ...l, strips: stripsOf(l, medicine(l.medicine).tablets_per_strip), unit_price: medicine(l.medicine).price }));
  const totals = () => orderTotals(pricedLines(), form.delivery_charge);

  function recount() {
    $$('.med', el).forEach((card, i) => {
      const line = form.lines[i];
      const m = medicine(line.medicine);
      const strips = m ? stripsOf(line, m.tablets_per_strip) : NaN;
      if (line.unit === 'tablets') $('[data-out=strips]', card).textContent = m ? packText(line.tablets, m.tablets_per_strip) : '-';
      else $('[data-out=tablets]', card).textContent = m ? tabletsFor(line.strips, m.tablets_per_strip) ?? '-' : '-';
      $('.units', card).hidden = !!m && !(m.tablets_per_strip > 0); // syrups and similar are sold by the unit only
      $('[data-out=price]', card).textContent = m ? money(m.price) : '-';
      $('[data-out=amount]', card).textContent = strips > 0 ? money(lineAmount(strips, m.price, line.disc_pct)) : '-';
    });
    const t = totals();
    $('#sums', el).innerHTML = String(html`<div><span>Medicines Total</span><span>${money(t.medicines_total)}</span></div>
      <div><span>Total Discount</span><span>${money(t.discount_total)}</span></div><div><span>Delivery Charge</span><span>${money(form.delivery_charge)}</span></div>`);
    $('#bill', el).textContent = rupees(t.bill_amount);
    const days = Number(form.reorder_days);
    $('#next', el).textContent = form.order_date && Number.isInteger(days) && days > 0 && days <= 365 ? `Next: ${showDate(addDays(form.order_date, days))}` : '';
  }

  function drawLines() {
    $('#lines', el).innerHTML = form.lines.map((l, i) => String(html`<div class="med">
      <div class="med-head"><b>Medicine ${i + 1}</b><button type="button" data-remove="${i}" aria-label="Remove medicine ${i + 1}">✕</button></div>
      <label>Medicine<span class="combo"><input data-field="line.${i}.medicine" data-key="medicine" value="${l.medicine}" autocapitalize="characters" placeholder="Type to search"></span></label>
      <div class="units" role="group" aria-label="Order in"><span>Order in</span>${[['strips', 'Strips'], ['tablets', 'Tablets']].map(([u, name]) => html`<button type="button" data-unit="${u}" aria-pressed="${(l.unit || 'strips') === u}">${name}</button>`)}</div>
      ${l.unit === 'tablets' ? html`<div class="grid">
        <label>Qty Tablets<input data-field="line.${i}.tablets" data-key="tablets" type="number" inputmode="numeric" min="1" step="1" value="${l.tablets}"></label>
        <label>To pack<span class="auto" data-out="strips"></span></label></div>` : html`<div class="grid">
        <label>Qty Strips<input data-field="line.${i}.strips" data-key="strips" type="number" inputmode="decimal" min="0" step="any" value="${l.strips}"></label>
        <label>Qty Tablets<span class="auto" data-out="tablets"></span></label></div>`}
      <label>Dosage <small>(pick, or type your own)</small><span class="combo"><input data-key="dosage" value="${l.dosage}" maxlength="200"></span></label>
      <div class="grid">
        <label>Price per Strip<span class="auto" data-out="price"></span></label>
        <label>Disc %<input data-field="line.${i}.disc_pct" data-key="disc_pct" type="number" inputmode="decimal" min="0" max="100" step="any" value="${l.disc_pct}"></label></div>
      <label>Amount after Disc<span class="auto" data-out="amount"></span></label></div>`)).join('');
    $$('.med', el).forEach((card, i) => {
      const line = form.lines[i];
      const useUnit = (unit) => { // the typed number stays, only its unit changes
        const typed = line.unit === 'tablets' ? line.tablets : line.strips;
        Object.assign(line, { unit, strips: unit === 'strips' ? typed : '', tablets: unit === 'tablets' ? typed : '' });
        keep();
        drawLines();
      };
      const focusQuantity = () => $('[data-key=strips],[data-key=tablets]', $$('.med', el)[i]).focus();
      const set = (name, value) => {
        line[name] = value;
        const m = name === 'medicine' && medicine(value);
        if (m && line.unit === 'tablets' && !(m.tablets_per_strip > 0)) { useUnit('strips'); focusQuantity(); return; }
        keep();
        recount();
      };
      $$('[data-unit]', card).forEach((b) => { b.onclick = () => { if (b.dataset.unit !== (line.unit || 'strips')) useUnit(b.dataset.unit); focusQuantity(); }; });
      $$('input[data-key]', card).forEach((input) => { input.addEventListener('input', () => set(input.dataset.key, input.value)); });
      const names = () => [...new Set([...activeNames(state.medicines), ...Object.values(form.old_prices).map((m) => m.name)])];
      combo($('[data-key=medicine]', card), (text) => search(names(), medicine(text) ? '' : text)
        .map((n) => { const m = medicine(n); return { value: n, note: money(m.price) + ' per strip' }; }), (item) => { set('medicine', item.value); focusQuantity(); }, true);
      combo($('[data-key=dosage]', card), (text) => { const all = activeNames(state.lists.dosage_patterns); return search(all, all.includes(text) ? '' : text).map((value) => ({ value })); },
        (item) => set('dosage', item.value));
      $('[data-remove]', card).onclick = () => { form.lines.splice(i, 1); if (!form.lines.length) form.lines.push(emptyLine()); keep(); drawLines(); };
    });
    recount();
  }

  /* ----- header fields ----- */
  for (const name of HEADER) {
    const field = $(`[data-field="${name}"]`, el);
    field.addEventListener(field.tagName === 'SELECT' ? 'change' : 'input', () => { form[name] = field.value; keep(); recount(); });
  }
  const setHeader = (values) => { Object.assign(form, values); for (const k of Object.keys(values)) $(`[data-field="${k}"]`, el).value = values[k]; keep(); };
  let wait;
  const findPatients = (text) => new Promise((resolve) => {
    clearTimeout(wait);
    if (text.length < 2) { resolve([]); return; }
    wait = setTimeout(() => api('patients?q=' + encodeURIComponent(text)).then((list) => resolve(list.map((p) => ({
      value: '', label: p.patient_name, note: [p.phone, `last order ${showDate(p.order_date)}`].filter(Boolean).join(' · '), p })))).catch(() => resolve([])), 250);
  });
  const usePatient = ({ p }) => setHeader({ patient_name: p.patient_name, phone: p.phone, address: p.address, doctor: p.doctor });
  combo($('[data-field=patient_name]', el), findPatients, usePatient);
  combo($('[data-field=phone]', el), findPatients, usePatient);
  combo($('[data-field=doctor]', el), (text) => { const all = activeNames(state.lists.doctors); return search(all, all.includes(text) ? '' : text).map((value) => ({ value })); },
    (item) => setHeader({ doctor: item.value }));

  $('#repeat', el).onclick = (event) => busy(event.target, async () => {
    if (isBlank(form.patient_name)) { showErrors({ patient_name: 'Type or pick the patient first' }, el); return; }
    const last = await api(`last-order?name=${encodeURIComponent(form.patient_name)}&phone=${encodeURIComponent(form.phone)}`);
    if (!last.order) { toast('No earlier confirmed order for this patient', true); return; }
    if (form.lines.some((l) => !isEmptyLine(l)) && !(await ask('Replace the medicines on this form with the last order?', 'Replace'))) return;
    const copied = copyLines(last.lines);
    form.lines = copied.lines;
    if (isBlank(form.reorder_days) && last.order.reorder_days) setHeader({ reorder_days: last.order.reorder_days });
    keep();
    drawLines();
    toast(`Copied from ${orderRef(last.order.id)} (${showDate(last.order.order_date)}).${lostNote(copied.lost)}`);
  });
  $('#add', el).onclick = () => { form.lines.push(emptyLine(form.lines.at(-1)?.unit)); keep(); drawLines(); $$('[data-key=medicine]', el).at(-1).focus(); };
  if ($('#clear', el)) $('#clear', el).onclick = async () => { if (await ask('Remove what you typed here?', 'Remove', 'Keep')) { store.remove(key); openForm(el, form.id); } };
  $('form', el).onsubmit = (event) => event.preventDefault();

  /* ----- saving ----- */
  async function save(action, button) {
    const errors = checkOrder(form, action === 'confirm');
    form.lines.forEach((l, i) => { if (!isBlank(l.medicine) && !medicine(l.medicine)) errors[`line.${i}.medicine`] = 'Not in the medicine list. Pick from the list.'; });
    showErrors(errors, el);
    if (Object.keys(errors).length) { toast('Please correct the fields in red', true); return; }
    if (action === 'confirm' && !(await confirmSummary(form, pricedLines(), totals(), medicine))) return;
    await busy(button, async () => {
      // The same submit_id is used again only if nothing changed, so a repeat tap on weak signal never saves twice.
      const content = JSON.stringify([action, HEADER.map((k) => form[k]), form.lines]);
      if (form.sent !== content) { form.sent = content; form.submit_id = uid(); keep(); }
      let answer;
      try {
        answer = await api('orders', { body: { ...Object.fromEntries(HEADER.map((k) => [k, form[k]])), lines: form.lines, id: form.id, version: form.version,
          client_id: form.client_id, submit_id: form.submit_id, action, expected_bill: totals().bill_amount } });
      } catch (error) {
        if (error.code === 'PRICE') { await refreshLists().catch(() => {}); recount(); }
        throw error;
      }
      store.remove(key);
      const words = answer.stage === 'Draft' ? 'saved as Draft' : confirmed ? 'updated' : 'confirmed';
      const draftNote = answer.matched_draft ? ' This patient already had a Draft, so that Draft was updated.' : '';
      if (answer.email_error) toast(`Order saved but e-mail failed. ${answer.ref} ${words}.${draftNote} Use Resend on the order screen.`, true);
      else toast(`${answer.ref} ${words}.${draftNote}`);
      if (form.doctor && !activeNames(state.lists.doctors).includes(form.doctor)) refreshLists().catch(() => {});
      location.hash = answer.stage === 'Draft' ? '#/drafts' : `#/order/${answer.id}`;
    });
  }
  if ($('#draft', el)) $('#draft', el).onclick = (event) => save('draft', event.currentTarget);
  $('#confirm', el).onclick = (event) => save('confirm', event.currentTarget);
  drawLines();
}

async function confirmSummary(form, lines, t, medicine) {
  const answer = await dialog(html`<h2>${form.stage === 'Confirmed' ? 'Save these changes?' : 'Confirm this order?'}</h2>
    <p><b>${form.patient_name}</b> ${form.phone}</p><p>${showDate(form.order_date)} · reorder after ${form.reorder_days} days</p>
    <table style="margin:12px 0">${lines.map((l) => html`<tr><td>${medicine(l.medicine).name}<br><small>${quantityText(l)}${l.unit === 'tablets' && l.strips >= 1 ? ` (${packText(l.tablets, medicine(l.medicine).tablets_per_strip)})` : ''}${l.dosage ? ' · ' + l.dosage : ''}${Number(l.disc_pct) ? ` · ${l.disc_pct}% off` : ''}</small></td>
      <td class="num">${money(lineAmount(l.strips, l.unit_price, l.disc_pct))}</td></tr>`)}</table>
    <div class="sums"><div><span>Medicines Total</span><span>${money(t.medicines_total)}</span></div>
      <div><span>Total Discount (avg ${t.average_disc.toFixed(2)}%)</span><span>${money(t.discount_total)}</span></div>
      <div><span>Delivery Charge</span><span>${money(form.delivery_charge)}</span></div>
      <div style="font-size:1.25rem"><b>Bill Amount</b><b>${rupees(t.bill_amount)}</b></div></div>
    <div class="row"><button data-close="">No, go back</button><button class="go" data-close="yes">Yes, ${form.stage === 'Confirmed' ? 'save' : 'confirm'}</button></div>`);
  return answer === 'yes';
}
