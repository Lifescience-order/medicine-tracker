// Builds and sends the order e-mails through Resend.
import { averageDiscount, packText, showDate, addDays, money, rupees, orderRef } from '../public/shared.js';

const esc = (text) => String(text ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const TITLES = { new: 'New Order', updated: 'UPDATED Order', cancelled: 'CANCELLED Order' };

export function buildEmail(kind, order, lines) {
  const ref = orderRef(order.id);
  const subject = `${TITLES[kind]} ${ref}`;
  const nextDate = order.reorder_days ? showDate(addDays(order.order_date, order.reorder_days)) : '';
  const notice = kind === 'updated' ? 'This order was changed after it was confirmed'
    : kind === 'cancelled' ? `This order was cancelled. Reason: ${order.cancel_reason || '-'}` : '';
  const details = [
    ['Order Ref', ref], ['Date', showDate(order.order_date)], ['Patient', order.patient_name], ['Phone', order.phone],
    ['Address', order.address], ['Prescribed By', order.doctor], ['Entered By', order.entered_by],
    ['Order Received From', order.source],
    ['Reorder After', order.reorder_days ? `${order.reorder_days} days (${nextDate})` : ''],
    ['Special Instructions', order.instructions]
  ];
  const totals = [
    ['Medicines Total', money(order.medicines_total)],
    [`Total Discount (avg ${averageDiscount(order.medicines_total, order.discount_total).toFixed(2)}%)`, money(order.discount_total)],
    ['Delivery', money(order.delivery_charge)],
    ['BILL AMOUNT', rupees(order.bill_amount)]
  ];
  const headings = ['Medicine', 'Strips', 'Tablets', 'Dosage', 'Price/Strip', 'Disc %', 'Amount'];
  const rows = lines.map((l) => [l.medicine_name, l.unit === 'tablets' ? packText(l.tablets, l.tablets_per_strip) : l.strips, l.tablets ?? '', l.dosage, money(l.unit_price), l.disc_pct, money(l.line_amount)]);
  const cell = 'border:1px solid #d9c9cf;padding:7px 9px;text-align:left;vertical-align:top';

  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#2b1a20">
<h2 style="color:#7b1e3a;margin:0 0 10px">${esc(subject)}</h2>
${notice ? `<p style="color:#c00000;font-weight:bold">${esc(notice)}</p>` : ''}
<table style="border-collapse:collapse;margin-bottom:16px">${details.map(([k, v]) =>
    `<tr><th style="${cell};background:#f6edf0">${esc(k)}</th><td style="${cell}">${esc(v || '-').replace(/\n/g, '<br>')}</td></tr>`).join('')}</table>
<table style="border-collapse:collapse;margin-bottom:16px"><tr>${headings.map((t) => `<th style="${cell};background:#7b1e3a;color:#ffffff">${t}</th>`).join('')}</tr>
${rows.map((r) => `<tr>${r.map((v) => `<td style="${cell}">${esc(v)}</td>`).join('')}</tr>`).join('')}</table>
<table style="border-collapse:collapse">${totals.map(([k, v], i) =>
    `<tr><th style="${cell}${i === 3 ? ';font-size:17px' : ''}">${esc(k)}</th><td style="${cell};text-align:right${i === 3 ? ';font-size:17px;font-weight:bold' : ''}">${esc(v)}</td></tr>`).join('')}</table></div>`;

  const text = [subject, notice, '', ...details.map(([k, v]) => `${k}: ${v || '-'}`), '', 'MEDICINES',
    ...rows.map((r, i) => `${i + 1}. ${r[0]} | Strips ${r[1]} | Tablets ${r[2] === '' ? '-' : r[2]} | ${r[3] || '-'} | ${r[4]}/strip | Disc ${r[5]}% | ${r[6]}`),
    '', ...totals.map(([k, v]) => `${k}: ${v}`)].join('\n');
  return { subject, html, text };
}

// Returns '' when sent, or a short reason when it failed. Never throws, so an order is never lost.
export async function sendEmail(env, settings, message, idempotencyKey) {
  const to = String(settings.email_to || '').split(',').map((a) => a.trim()).filter(Boolean).slice(0, 5);
  if (!to.length) return 'No order e-mail address is set (Settings, E-mail)';
  if (!env.RESEND_API_KEY) return 'RESEND_API_KEY is not set in Cloudflare';
  try {
    const headers = { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' };
    if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', headers, signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ from: `Medicine Tracker <${settings.email_from || 'onboarding@resend.dev'}>`, to, ...message })
    });
    if (response.ok) return '';
    const problem = await response.json().catch(() => ({}));
    return String(problem.message || `Resend error ${response.status}`).slice(0, 300);
  } catch {
    return 'Could not reach the e-mail service';
  }
}
