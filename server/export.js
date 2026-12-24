// CSV files (open in Excel) and the full backup file.
import { showDate, addDays, orderRef, roundTo, averageDiscount, todayIndia } from '../public/shared.js';

function cell(value) {
  let text = String(value ?? '');
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = "'" + text; // stops Excel running text as a formula
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function file(name, body, type) {
  return new Response(body, { headers: { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${name}"` } });
}

function csv(name, headings, rows) {
  const body = '\uFEFF' + [headings, ...rows].map((row) => row.map(cell).join(',')).join('\r\n') + '\r\n';
  return file(`${name}-${todayIndia()}.csv`, body, 'text/csv; charset=utf-8');
}

const showTime = (iso) => (iso ? `${showDate(new Date(Date.parse(iso) + 5.5 * 3600 * 1000).toISOString())} ${new Date(Date.parse(iso) + 5.5 * 3600 * 1000).toISOString().slice(11, 16)}` : '');

export async function exportOrders(db, OVERALL, REORDER, today, days) {
  const { results } = await db.prepare(`SELECT o.*, ${OVERALL} AS overall, ${REORDER} AS reorder_status,
    (SELECT group_concat(medicine_name || CASE WHEN unit = 'tablets' THEN ' ' || printf('%g', tablets) || ' tablets' ELSE ' x' || printf('%g', strips) END || CASE WHEN dosage = '' THEN '' ELSE ' (' || dosage || ')' END, '; ') FROM order_lines l WHERE l.order_id = o.id) AS medicines
    FROM orders o ORDER BY o.id`).bind(today, days).all();
  return csv('orders', ['Order Ref', 'Order Stage', 'Overall Status', 'Invoice No', 'Date', 'Patient Name', 'Phone', 'Address', 'Prescribed By', 'Entered By',
    'Order Received From', 'Medicines & Dosage', 'Medicines Total', 'Discount', 'Average Disc %', 'Delivery Charge', 'Bill Amount', 'Special Instructions',
    'Payment Status', 'Payment Mode', 'Payment Verified By', 'Package Status', 'Packed By', 'Dispatch Status', 'Dispatched By', 'Dispatch Date', 'Courier',
    'Tracking No.', 'Refund Handled By', 'Remarks', 'Reorder After (days)', 'Next Reorder Date', 'Reorder Status', 'Follow-up Result', 'Cancel Reason', 'Last Updated', 'Updated By'],
  results.map((o) => [orderRef(o.id), o.stage, o.overall, o.invoice_no, showDate(o.order_date), o.patient_name, o.phone, o.address, o.doctor, o.entered_by,
    o.source, o.medicines, o.medicines_total, o.discount_total, averageDiscount(o.medicines_total, o.discount_total), o.delivery_charge, o.bill_amount, o.instructions,
    o.payment_status, o.payment_mode, o.payment_verified_by, o.package_status, o.packed_by, o.dispatch_status, o.dispatched_by, showDate(o.dispatch_date), o.courier,
    o.tracking_no, o.refund_handled_by, o.remarks, o.reorder_days, o.reorder_days ? showDate(addDays(o.order_date, o.reorder_days)) : '', o.reorder_status,
    o.followup_result, o.cancel_reason, showTime(o.updated_at), o.updated_by]));
}

export async function exportLines(db) {
  const { results } = await db.prepare(`SELECT o.invoice_no, o.order_date, o.patient_name, o.stage, l.* FROM order_lines l JOIN orders o ON o.id = l.order_id
    ORDER BY o.id, l.line_no`).all();
  return csv('sales-log', ['Invoice No', 'Date', 'Patient Name', 'Medicine', 'Strips', 'Dosage Pattern', 'Unit Price', 'Discount %', 'Discount (₹)', 'Line Total', 'Order Ref', 'Tablets', 'Order Stage', 'Ordered In'],
    results.map((l) => [l.invoice_no, showDate(l.order_date), l.patient_name, l.medicine_name, roundTo(l.strips, 4), l.dosage, l.unit_price, l.disc_pct,
      roundTo(roundTo(l.strips * l.unit_price, 2) - l.line_amount, 2), l.line_amount, orderRef(l.order_id), l.tablets, l.stage, l.unit === 'tablets' ? 'Tablets' : 'Strips']));
}

export async function exportFollowups(db) {
  const { results } = await db.prepare(`SELECT f.*, o.patient_name, o.phone, o.order_date, o.reorder_days FROM followups f JOIN orders o ON o.id = f.order_id ORDER BY f.id`).all();
  return csv('follow-ups', ['Call Date', 'Order Ref', 'Patient Name', 'Phone', 'Order Date', 'Next Reorder Date', 'Follow-up Result', 'Follow-up By', 'Notes', 'Logged By'],
    results.map((f) => [showTime(f.created_at), orderRef(f.order_id), f.patient_name, f.phone, showDate(f.order_date),
      f.reorder_days ? showDate(addDays(f.order_date, f.reorder_days)) : '', f.result, f.followup_by, f.notes, f.created_by]));
}

const TABLES = ['staff', 'medicines', 'dosage_patterns', 'doctors', 'sources', 'couriers', 'payment_modes', 'settings', 'orders', 'order_lines', 'followups', 'audit_log'];

// One .sql file with everything. To restore: run schema.sql in a new empty database, then run this file.
export async function exportBackup(db) {
  const results = await db.batch(TABLES.map((t) => db.prepare(`SELECT * FROM ${t}`)));
  const literal = (v) => (v === null ? 'NULL' : typeof v === 'number' ? String(v)
    : `'${String(v).replace(/'/g, "''")}'`.replace(/\r?\n/g, "' || char(10) || '"));
  const out = [];
  TABLES.forEach((table, i) => {
    const rows = results[i].results;
    for (const row of rows) out.push(`INSERT OR REPLACE INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.values(row).map(literal).join(', ')});`);
  });
  return file(`medicine-tracker-backup-${todayIndia()}.sql`, out.join('\n') + '\n', 'application/sql; charset=utf-8');
}
