// Business totals.
import { $, $$, html, api, toast } from '/core.js';
import { todayIndia, rupees, money, averageDiscount } from '/shared.js';

const range = { kind: 'month', from: '', to: '' };

export async function dashboardScreen(el) {
  const today = todayIndia();
  if (range.kind === 'today') Object.assign(range, { from: today, to: today });
  if (range.kind === 'month') Object.assign(range, { from: today.slice(0, 8) + '01', to: today.slice(0, 8) + new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 0)).getUTCDate() });
  const d = await api('dashboard?' + new URLSearchParams({ from: range.from, to: range.to }));
  const t = d.totals;
  const tile = (name, value, note = '', lead = '') => html`<div class="tile ${lead}"><span>${name}</span><b>${value}</b><span>${note}</span></div>`;
  const table = (title, rows, cells, heads) => html`<h2>${title}</h2>${rows.length ? html`<div class="scroll"><table><tr>${heads.map((h, i) => html`<th class="${i ? 'num' : ''}">${h}</th>`)}</tr>
    ${rows.map((r) => html`<tr>${cells(r).map((c, i) => html`<td class="${i ? 'num' : ''}">${c}</td>`)}</tr>`)}</table></div>` : html`<p class="empty">Nothing in these dates.</p>`}`;
  const sales = (title, rows) => table(title, rows, (r) => [r.name, r.orders, rupees(r.value)], [title.replace('Sales by ', ''), 'Orders', 'Bill value']);
  el.innerHTML = String(html`<div class="row">${[['today', 'Today'], ['month', 'This month'], ['custom', 'Choose dates']].map(([k, n]) => html`<button data-kind="${k}" class="${range.kind === k ? 'main' : ''}">${n}</button>`)}</div>
    ${range.kind === 'custom' ? html`<div class="grid"><label>From<input id="from" type="date" value="${range.from}"></label><label>To<input id="to" type="date" value="${range.to}"></label></div>` : ''}
    <div class="tiles">${tile('Total Billed', rupees(t.billed), `${t.confirmed} confirmed orders`, 'lead')}${tile('Payment Received', rupees(t.paid), `${t.paid_count} orders paid`)}
      ${tile('COD to Collect', rupees(t.cod), `${t.cod_count} orders`)}${tile('Awaiting Payment', rupees(t.awaiting), `${t.awaiting_count} orders, incl. partially paid`)}
      ${tile('Confirmed Orders', t.confirmed)}${tile('Average Bill', rupees(t.confirmed ? t.billed / t.confirmed : 0))}
      ${tile('Total Discount', money(t.discount), `${averageDiscount(t.gross, t.discount).toFixed(2)}% of gross`)}
      ${tile('Drafts', t.drafts_count, `${rupees(t.drafts)}, not counted`)}${tile('Cancelled', t.cancelled_count, `${rupees(t.cancelled)}, not counted`)}</div>
    ${sales('Sales by Staff', d.byStaff)}${sales('Sales by Doctor', d.byDoctor)}${sales('Sales by Source', d.bySource)}
    ${table('Top medicines', d.medicines, (r) => [r.name, Number(r.strips.toFixed(2)), money(r.value)], ['Medicine', 'Strips', 'Sales'])}`);
  $$('[data-kind]', el).forEach((b) => { b.onclick = () => { range.kind = b.dataset.kind; draw(); }; });
  const draw = () => dashboardScreen(el).catch((e) => toast(e.message, true));
  for (const k of ['from', 'to']) if ($('#' + k, el)) $('#' + k, el).onchange = (e) => { range[k] = e.target.value; draw(); };
}
