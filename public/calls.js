// Reorder follow-up: who to call, most urgent first.
import { $, $$, html, state, api, busy, toast, dialog, showErrors, options, staffWith, statusClass, phoneLinks, showTime } from '/core.js';
import { startReorder } from '/order-form.js';
import { FOLLOWUP_RESULTS, showDate, orderRef } from '/shared.js';

export async function logCall(order) {
  return dialog(html`<h2>Log call: ${order.patient_name}</h2>
    <label>Follow-up Result *<select data-field="result">${options(FOLLOWUP_RESULTS, '')}</select></label>
    <label>Follow-up By *<select data-field="followup_by">${options(staffWith(), staffWith().includes(state.me.name) ? state.me.name : '')}</select></label>
    <label>Notes<textarea data-field="notes" maxlength="1000"></textarea></label>
    <div class="row"><button data-close="">Close</button><button id="save-call" class="main">Save call</button></div>`, (box, close) => {
    $('#save-call', box).onclick = (e) => busy(e.target, async () => {
      showErrors({}, box);
      await api(`orders/${order.id}/followups`, { body: Object.fromEntries($$('[data-field]', box).map((f) => [f.dataset.field, f.value])) });
      close('saved');
      toast('Call saved');
    });
  });
}

const daysText = (n) => (n < 0 ? `${-n} day${n === -1 ? '' : 's'} late` : n === 0 ? 'today' : `${n} day${n === 1 ? '' : 's'} left`);

export async function callsScreen(el) {
  const { counts, calls } = await api('calls');
  el.innerHTML = String(html`<div class="tiles">${['Overdue', 'Due - Call Now', 'Upcoming', 'Reordered', 'Closed'].map((s) => html`<div class="tile"><span>${s}</span><b>${counts[s]}</b></div>`)}</div>
    ${calls.length ? calls.map((c, i) => html`<div class="card"><span class="line"><strong>${c.patient_name}</strong><span class="status ${statusClass(c.reorder_status)}">${c.reorder_status}</span></span>
      <p><b>${daysText(c.days_left)}</b> · reorder on ${showDate(c.next_date)}</p>
      <p><a href="#/order/${c.id}">${orderRef(c.id)}</a> · ordered ${showDate(c.order_date)} · ${c.entered_by}</p><p>${c.medicines}</p>
      ${c.followup_result ? html`<p>Last call: <b>${c.followup_result}</b> ${showTime(c.last_call)}${c.last_notes ? `. ${c.last_notes}` : ''}</p>` : ''}
      <div class="row">${c.phone ? phoneLinks(c.phone) : html`<p>No phone number</p>`}</div>
      <div class="row"><button data-log="${i}">Log call</button><button data-reorder="${i}" class="main">Create reorder</button></div></div>`)
    : html`<p class="empty">Nobody to call. Confirmed orders appear here with their reorder date.</p>`}`);
  $$('[data-log]', el).forEach((b) => { b.onclick = () => busy(b, async () => { if (await logCall(calls[b.dataset.log])) await callsScreen(el); }); });
  $$('[data-reorder]', el).forEach((b) => { b.onclick = () => busy(b, () => startReorder(calls[b.dataset.reorder])); });
}
