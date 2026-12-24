// All data requests. Every request reaching this file is already logged in.
import {
  roundTo, PAYMENT_STATUSES, PACKAGE_STATUSES, DISPATCH_STATUSES, FOLLOWUP_RESULTS, OVERALL_STATUSES, JOBS,
  isBlank, isEmptyLine, cleanPhone, nameKey, isDate, todayIndia, orderTotals, lineAmount, tabletsFor, stripsOf, quantityText, checkOrder, orderRef, addDays
} from '../public/shared.js';
import { buildEmail, sendEmail } from './email.js';
import { exportOrders, exportLines, exportFollowups, exportBackup } from './export.js';

// Databases made before the Strips / Tablets choice get the new column by itself, once. Old lines stay in strips.
let checkedDatabase = false;
async function upgradeDatabase(db) {
  if (checkedDatabase) return;
  try { await db.prepare('SELECT unit FROM order_lines LIMIT 1').all(); } catch (error) {
    if (!/no such column/i.test(error.message)) throw error;
    try { await db.prepare(`ALTER TABLE order_lines ADD COLUMN unit TEXT NOT NULL DEFAULT 'strips'`).run(); } catch (again) {
      if (!/duplicate column/i.test(again.message)) throw again; // another phone did it at the same moment
    }
  }
  checkedDatabase = true;
}

class Problem extends Error {
  constructor(status, message, extra = {}) { super(message); this.status = status; this.extra = extra; }
}
const fail = (status, message, extra) => { throw new Problem(status, message, extra); };
const clean = (value, max = 200) => String(value ?? '').trim().slice(0, max);
const now = () => new Date().toISOString();
const changed = (result) => result.meta.changes;

// Overall Status, checked in the order the business uses.
export const OVERALL = `CASE WHEN o.stage = 'Draft' THEN 'Draft' WHEN o.stage = 'Cancelled' THEN 'Cancelled'
  WHEN o.payment_status = 'Refunded' THEN 'Refunded' WHEN o.payment_status = 'Refund Requested' THEN 'Refund Requested'
  WHEN o.payment_status = 'Failed' THEN 'Payment Failed' WHEN o.dispatch_status = 'Returned' THEN 'Returned'
  WHEN o.dispatch_status = 'Delivered' THEN 'Delivered' WHEN o.dispatch_status = 'Dispatched' THEN 'Dispatched'
  WHEN o.payment_status IN ('Paid','COD') THEN CASE WHEN o.package_status = 'Packed' THEN 'Packed - Ready to Dispatch' ELSE 'Paid - To Pack' END
  ELSE 'Awaiting Payment' END`;

// ?1 = today, ?2 = call this many days before. Same patient = same name, and same phone when both orders have one.
export const REORDER = `CASE WHEN o.stage <> 'Confirmed' OR o.reorder_days IS NULL THEN ''
  WHEN EXISTS (SELECT 1 FROM orders n WHERE n.name_key = o.name_key AND n.stage = 'Confirmed'
    AND (n.phone = o.phone OR n.phone = '' OR o.phone = '')
    AND (n.order_date > o.order_date OR (n.order_date = o.order_date AND n.id > o.id))) THEN 'Reordered'
  WHEN o.followup_result = 'Not Continuing' THEN 'Closed'
  WHEN julianday(o.order_date) + o.reorder_days < julianday(?1) THEN 'Overdue'
  WHEN julianday(o.order_date) + o.reorder_days - julianday(?1) <= ?2 THEN 'Due - Call Now' ELSE 'Upcoming' END`;

const SIMPLE_LISTS = ['dosage_patterns', 'doctors', 'sources', 'couriers', 'payment_modes'];

export async function handleApi(context, user, url) {
  const { request, env } = context;
  const parts = url.pathname.slice(5).split('/').filter(Boolean);
  const method = request.method;
  try {
    let body = {};
    if (method !== 'GET') {
      // This header cannot be sent by another website, so other sites cannot act as a logged-in user.
      if (request.headers.get('X-App') !== '1') fail(400, 'Request refused');
      if (method !== 'DELETE') body = await request.json().catch(() => fail(400, 'The data could not be read'));
      if (!body || typeof body !== 'object') fail(400, 'The data could not be read');
    }
    await upgradeDatabase(env.DB);
    const result = await route({ env, db: env.DB, user, url, q: url.searchParams, body }, method, parts);
    return result instanceof Response ? result : Response.json(result);
  } catch (error) {
    if (error instanceof Problem) return Response.json({ error: error.message, ...error.extra }, { status: error.status });
    console.error('API error', method, parts[0], String(error.message).slice(0, 120)); // no patient data here
    return Response.json({ error: 'Something went wrong on the server. Please try again.' }, { status: 500 });
  }
}

function ownerOnly(c) { if (c.user.role !== 'owner') fail(403, 'Only the owner can do this'); }

async function route(c, method, [area, a, b]) {
  const key = `${method} ${area}`;
  if (key === 'GET bootstrap') return bootstrap(c);
  if (key === 'GET patients') return patients(c);
  if (key === 'GET last-order') return lastOrder(c);
  if (key === 'GET orders') return a ? orderDetail(c, orderId(a)) : orderList(c);
  if (key === 'POST orders') {
    if (!a) return saveOrder(c);
    if (b === 'cancel') return cancelOrder(c, orderId(a));
    if (b === 'email') return resendEmail(c, orderId(a));
    if (b === 'tracking') return saveTracking(c, orderId(a));
    if (b === 'followups') return addFollowup(c, orderId(a));
  }
  if (key === 'GET calls') return callList(c);
  if (key === 'GET dashboard') return dashboard(c);
  if (key === 'DELETE orders' && a) { ownerOnly(c); return deleteOrder(c, orderId(a)); }

  // Everything below is owner only.
  if (['settings', 'staff', 'medicines', 'lists', 'import', 'export', 'patient-data', 'test-email', 'logout-all'].includes(area)) ownerOnly(c);
  if (key === 'POST settings') return saveSettings(c);
  if (key === 'POST staff') return saveStaff(c);
  if (key === 'POST medicines') return saveMedicine(c);
  if (key === 'POST lists') return saveListItem(c, a);
  if (key === 'POST test-email') return testEmail(c);
  if (key === 'POST logout-all') return logoutAll(c);
  if (key === 'POST import' && a === 'medicines') return importMedicines(c);
  if (key === 'POST import' && a === 'orders') return importOrders(c);
  if (key === 'POST patient-data') return patientData(c);
  if (key === 'GET export') {
    if (a === 'orders') return exportOrders(c.db, OVERALL, REORDER, todayIndia(), await callDays(c));
    if (a === 'lines') return exportLines(c.db);
    if (a === 'followups') return exportFollowups(c.db);
    if (a === 'backup') return exportBackup(c.db);
  }
  return fail(404, 'Not found');
}

const orderId = (text) => (/^\d{1,9}$/.test(text) ? Number(text) : fail(404, 'Order not found'));

async function getSettings(c) {
  const { results } = await c.db.prepare('SELECT key, value FROM settings').all();
  return Object.fromEntries(results.map((r) => [r.key, r.value]));
}
async function callDays(c) { return Number((await getSettings(c)).call_days_before ?? 5); }

const audit = (c, action, id, detail = '') => c.db.prepare(
  'INSERT INTO audit_log (at, user_email, action, order_id, detail) VALUES (?,?,?,?,?)').bind(now(), c.user.email, action, id, detail);

/* ---------- Lists for the screens ---------- */

async function bootstrap(c) {
  const [staff, medicines, settings, ...lists] = await c.db.batch([
    c.db.prepare('SELECT id, name, email, role, jobs, active FROM staff ORDER BY name'),
    c.db.prepare('SELECT id, name, type, price, tablets_per_strip, active FROM medicines ORDER BY name'),
    c.db.prepare('SELECT key, value FROM settings'),
    ...SIMPLE_LISTS.map((t) => c.db.prepare(`SELECT id, name, active FROM ${t} ORDER BY id`))
  ]);
  const isOwner = c.user.role === 'owner';
  const allSettings = Object.fromEntries(settings.results.map((r) => [r.key, r.value]));
  return {
    me: c.user,
    today: todayIndia(),
    staff: staff.results.map((s) => (isOwner ? s : { id: s.id, name: s.name, jobs: s.jobs, active: s.active })),
    medicines: medicines.results,
    lists: Object.fromEntries(SIMPLE_LISTS.map((t, i) => [t, lists[i].results])),
    settings: isOwner ? allSettings : { call_days_before: allSettings.call_days_before }
  };
}

/* ---------- Patients ---------- */

const likeText = (text) => `%${text.replace(/[\\%_]/g, (m) => '\\' + m)}%`;

async function patients(c) {
  const text = nameKey(c.q.get('q'));
  if (text.length < 2) return [];
  const digits = text.replace(/\D/g, '');
  const { results } = await c.db.prepare(`SELECT patient_name, name_key, phone, address, doctor, order_date FROM orders
    WHERE stage <> 'Cancelled' AND (name_key LIKE ?1 ESCAPE '\\' OR (?2 <> '' AND phone LIKE ?2)) ORDER BY order_date DESC, id DESC LIMIT 80`)
    .bind(likeText(text), digits.length >= 3 && !/[a-z]/.test(text) ? `%${digits}%` : '').all();
  const seen = new Set();
  return results.filter((r) => { const k = r.name_key + '|' + r.phone; return !seen.has(k) && seen.add(k); }).slice(0, 8);
}

async function lastOrder(c) {
  const phone = cleanPhone(c.q.get('phone')) || '';
  const order = await c.db.prepare(`SELECT id, patient_name, phone, address, doctor, source, order_date, reorder_days FROM orders
    WHERE name_key = ?1 AND stage = 'Confirmed' AND (?2 = '' OR phone = '' OR phone = ?2) ORDER BY order_date DESC, id DESC LIMIT 1`)
    .bind(nameKey(c.q.get('name')), phone).first();
  if (!order) return { order: null };
  return { order, lines: await getLines(c, order.id) };
}

/* ---------- Orders: read ---------- */

async function getLines(c, id) {
  return (await c.db.prepare('SELECT * FROM order_lines WHERE order_id = ? ORDER BY line_no').bind(id).all()).results;
}
async function getOrder(c, id) {
  return (await c.db.prepare('SELECT * FROM orders WHERE id = ?').bind(id).first()) || fail(404, 'Order not found');
}

async function orderDetail(c, id) {
  const days = await callDays(c);
  const [order, lines, followups, history] = await c.db.batch([
    c.db.prepare(`SELECT o.*, ${OVERALL} AS overall, ${REORDER} AS reorder_status FROM orders o WHERE o.id = ?3`).bind(todayIndia(), days, id),
    c.db.prepare('SELECT * FROM order_lines WHERE order_id = ? ORDER BY line_no').bind(id),
    c.db.prepare('SELECT * FROM followups WHERE order_id = ? ORDER BY id DESC').bind(id),
    c.db.prepare('SELECT at, user_email, action, detail FROM audit_log WHERE order_id = ? ORDER BY id DESC LIMIT 50').bind(id)
  ]);
  if (!order.results.length) fail(404, 'Order not found');
  return { order: order.results[0], lines: lines.results, followups: followups.results, history: history.results };
}

async function orderList(c) {
  const where = [];
  const values = [];
  const add = (sql, ...items) => { where.push(sql); values.push(...items); };
  const text = clean(c.q.get('q'), 100);
  if (text) {
    const ref = /^(?:ord-?)?0*(\d{1,9})$/i.exec(text);
    const digits = text.replace(/\D/g, '');
    const phone = /[a-z]/i.test(text) || digits.length < 3 ? null : cleanPhone(text) || digits;
    add(`(o.name_key LIKE ? ESCAPE '\\' OR o.invoice_no LIKE ? ESCAPE '\\' OR (? IS NOT NULL AND o.phone LIKE ?) OR o.id = ?)`,
      likeText(nameKey(text)), likeText(text), phone, phone ? `%${phone}%` : '', ref ? Number(ref[1]) : -1);
  }
  const status = c.q.get('status');
  if (OVERALL_STATUSES.includes(status)) add(`${OVERALL} = ?`, status);
  if (isDate(c.q.get('from'))) add('o.order_date >= ?', c.q.get('from'));
  if (isDate(c.q.get('to'))) add('o.order_date <= ?', c.q.get('to'));
  if (c.q.get('staff')) add('o.entered_by = ?', c.q.get('staff'));
  const offset = Math.max(0, Math.floor(Number(c.q.get('offset')) || 0));
  const { results } = await c.db.prepare(`SELECT o.id, o.stage, o.patient_name, o.phone, o.order_date, o.bill_amount, o.invoice_no, o.entered_by,
      o.payment_status, o.courier, o.tracking_no, o.email_status, ${OVERALL} AS overall FROM orders o
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY o.id DESC LIMIT 51 OFFSET ?`).bind(...values, offset).all();
  return { orders: results.slice(0, 50), more: results.length > 50 };
}

/* ---------- Orders: save ---------- */

async function saveOrder(c) {
  const input = c.body;
  const confirming = input.action === 'confirm';
  const submitId = clean(input.submit_id, 60) || fail(400, 'The data could not be read');
  const clientId = clean(input.client_id, 60) || null;
  const lines = Array.isArray(input.lines) ? input.lines : [];
  if (lines.length > 200) fail(400, 'Too many medicine lines');
  const errors = checkOrder({ ...input, lines }, confirming);
  if (Object.keys(errors).length) fail(400, 'Please correct the fields in red', { fields: errors });

  const patient = clean(input.patient_name).replace(/\s+/g, ' ');
  const phone = cleanPhone(input.phone);
  let existing = null;
  let matchedDraft = false;
  if (input.id) {
    existing = await getOrder(c, orderId(String(input.id)));
  } else {
    if (clientId) existing = await c.db.prepare('SELECT * FROM orders WHERE client_id = ?').bind(clientId).first();
    if (!existing) {
      existing = await c.db.prepare(`SELECT * FROM orders WHERE stage = 'Draft' AND name_key = ? AND phone = ? ORDER BY id DESC LIMIT 1`)
        .bind(nameKey(patient), phone).first();
      matchedDraft = !!existing;
    }
  }
  // Same tap sent twice (weak signal): answer again without saving or e-mailing again.
  if (existing && existing.submit_id === submitId) return savedAnswer(existing, {});
  if (existing) {
    if (existing.stage === 'Cancelled') fail(409, `${orderRef(existing.id)} is cancelled and cannot be changed`);
    if (existing.stage === 'Confirmed' && !confirming) fail(409, 'A confirmed order cannot go back to Draft');
    if (input.id && Number(input.version) !== existing.version) {
      fail(409, `This order was changed by ${existing.updated_by} while you were editing. Open it again to see the latest.`, { code: 'STALE' });
    }
  }

  // Prices come from the database, never from the phone. Lines already on this order keep their old price.
  const wanted = lines.filter((l) => !isEmptyLine(l));
  const { results: listed } = await c.db.prepare(`SELECT name, price, tablets_per_strip FROM medicines
    WHERE active = 1 AND name IN (SELECT value FROM json_each(?))`).bind(JSON.stringify(wanted.map((l) => clean(l.medicine)))).all();
  const oldLines = existing ? await getLines(c, existing.id) : [];
  const prices = new Map(listed.map((m) => [m.name.toLowerCase(), m]));
  if (!matchedDraft) {
    for (const l of oldLines) prices.set(l.medicine_name.toLowerCase(), { name: l.medicine_name, price: l.unit_price, tablets_per_strip: l.tablets_per_strip });
  }
  const unknown = {};
  lines.forEach((l, i) => {
    if (isEmptyLine(l)) return;
    const m = prices.get(clean(l.medicine).toLowerCase());
    if (!m) unknown[`line.${i}.medicine`] = 'Not in the medicine list';
    else if (l.unit === 'tablets' && !(m.tablets_per_strip > 0)) unknown[`line.${i}.tablets`] = 'No tablet count for this medicine. Order it in strips.';
  });
  if (Object.keys(unknown).length) fail(400, 'Please correct the fields in red', { fields: unknown });

  const saved = wanted.map((l, i) => {
    const m = prices.get(clean(l.medicine).toLowerCase());
    const strips = stripsOf(l, m.tablets_per_strip);
    const disc = Number(l.disc_pct) || 0;
    return { line_no: i + 1, medicine_name: m.name, strips, unit: l.unit === 'tablets' ? 'tablets' : 'strips',
      tablets_per_strip: m.tablets_per_strip, tablets: l.unit === 'tablets' ? Number(l.tablets) : tabletsFor(strips, m.tablets_per_strip),
      dosage: clean(l.dosage), unit_price: m.price, disc_pct: disc, line_amount: lineAmount(strips, m.price, disc) };
  });
  const delivery = Number(input.delivery_charge) || 0;
  const totals = orderTotals(saved, delivery);
  if (!isBlank(input.expected_bill) && Number(input.expected_bill) !== totals.bill_amount) {
    fail(409, 'A medicine price was changed. Please check the new bill amount, then save again.', { code: 'PRICE' });
  }

  const enteredBy = clean(input.entered_by);
  if (!(existing && existing.entered_by === enteredBy)) await needJob(c, enteredBy, 'sales', 'entered_by');
  const stage = confirming ? 'Confirmed' : 'Draft';
  const at = now();
  const doctor = clean(input.doctor);
  const fields = {
    submit_id: submitId, stage, patient_name: patient, name_key: nameKey(patient), phone, address: clean(input.address, 1000),
    order_date: input.order_date, reorder_days: isBlank(input.reorder_days) ? null : Number(input.reorder_days), doctor,
    source: clean(input.source), entered_by: enteredBy, instructions: clean(input.instructions, 2000), delivery_charge: delivery,
    medicines_total: totals.medicines_total, discount_total: totals.discount_total, bill_amount: totals.bill_amount,
    updated_at: at, updated_by: c.user.email
  };
  const names = Object.keys(fields);
  const statements = [];
  if (existing) {
    statements.push(c.db.prepare(`UPDATE orders SET ${names.map((n) => n + ' = ?').join(', ')}, client_id = COALESCE(?, client_id), version = version + 1
      WHERE id = ? AND version = ?`).bind(...Object.values(fields), input.id ? null : clientId, existing.id, existing.version));
  } else {
    statements.push(c.db.prepare(`INSERT INTO orders (${names.join(', ')}, client_id, created_at, created_by)
      VALUES (${names.map(() => '?').join(', ')}, ?, ?, ?)`).bind(...Object.values(fields), clientId, at, c.user.email));
  }
  // The steps below only run if the line above really saved (they look for this submit_id).
  const mine = '(SELECT id FROM orders WHERE submit_id = ?1 AND updated_at = ?2)';
  const before = existing ? `Before: ${existing.stage}, bill ${existing.bill_amount}, ${oldLines.map((l) => `${l.medicine_name}: ${quantityText(l)}`).join('; ')}`.slice(0, 1500) : '';
  const action = !existing ? (confirming ? 'Created and confirmed' : 'Draft created')
    : existing.stage === 'Confirmed' ? 'Confirmed order edited' : confirming ? 'Draft confirmed' : 'Draft edited';
  statements.push(
    c.db.prepare(`DELETE FROM order_lines WHERE order_id = ${mine}`).bind(submitId, at),
    c.db.prepare(`INSERT INTO order_lines (order_id, line_no, medicine_name, strips, tablets_per_strip, tablets, unit, dosage, unit_price, disc_pct, line_amount)
      SELECT o.id, j.value->>'line_no', j.value->>'medicine_name', j.value->>'strips', j.value->>'tablets_per_strip', j.value->>'tablets', j.value->>'unit',
        j.value->>'dosage', j.value->>'unit_price', j.value->>'disc_pct', j.value->>'line_amount'
      FROM json_each(?3) j, orders o WHERE o.id = ${mine}`).bind(submitId, at, JSON.stringify(saved)),
    c.db.prepare(`INSERT INTO audit_log (at, user_email, action, order_id, detail) SELECT ?2, ?3, ?4, id, ?5 FROM orders WHERE id = ${mine}`)
      .bind(submitId, at, c.user.email, action, before)
  );
  if (doctor) statements.push(c.db.prepare('INSERT OR IGNORE INTO doctors (name) VALUES (?)').bind(doctor));
  statements.push(c.db.prepare('SELECT * FROM orders WHERE submit_id = ? AND updated_at = ?').bind(submitId, at));

  let results;
  try {
    results = await c.db.batch(statements);
  } catch (error) {
    if (!/UNIQUE/i.test(error.message) || !clientId) throw error;
    const twin = await c.db.prepare('SELECT * FROM orders WHERE client_id = ?').bind(clientId).first();
    if (twin && twin.submit_id === submitId) return savedAnswer(twin, {});
    throw error;
  }
  const order = results.at(-1).results[0];
  if (!order) fail(409, 'This order was changed by someone else just now. Open it again to see the latest.', { code: 'STALE' });

  let emailError = null;
  if (confirming) emailError = await mailOrder(c, order, saved, existing && existing.stage === 'Confirmed' ? 'updated' : 'new', submitId);
  return savedAnswer(order, { matched_draft: matchedDraft, email_error: emailError });
}

function savedAnswer(order, { matched_draft = false, email_error = order.email_status === 'failed' ? order.email_error : null }) {
  return { id: order.id, ref: orderRef(order.id), stage: order.stage, version: order.version, bill_amount: order.bill_amount, matched_draft, email_error };
}

async function needJob(c, name, job, field) {
  const row = await c.db.prepare('SELECT jobs FROM staff WHERE name = ? AND active = 1').bind(name).first();
  if (!row || !row.jobs.split(',').includes(job)) {
    fail(400, 'Please correct the fields in red', { fields: { [field]: `Pick a staff member with the ${JOBS[job]} job` } });
  }
}

async function mailOrder(c, order, lines, kind, submitId) {
  const error = await sendEmail(c.env, await getSettings(c), buildEmail(kind, order, lines), submitId ? `${kind}-${order.id}-${submitId}` : '');
  await c.db.prepare('UPDATE orders SET email_kind = ?, email_status = ?, email_error = ? WHERE id = ?')
    .bind(kind, error ? 'failed' : 'sent', error, order.id).run();
  return error || null;
}

async function resendEmail(c, id) {
  const order = await getOrder(c, id);
  if (order.stage === 'Draft') fail(409, 'Drafts are not e-mailed');
  if (order.stage === 'Cancelled' && order.email_kind !== 'cancelled') fail(409, 'This order was cancelled as a draft, so there is no e-mail to send');
  const kind = order.stage === 'Cancelled' ? 'cancelled' : order.email_kind === 'updated' ? 'updated' : 'new';
  const error = await mailOrder(c, order, await getLines(c, id), kind, '');
  await audit(c, error ? 'E-mail failed' : 'E-mail sent again', id).run();
  return { email_error: error };
}

async function cancelOrder(c, id) {
  const reason = clean(c.body.reason, 500) || fail(400, 'Type the reason for cancelling', { fields: { reason: 'Type the reason' } });
  const order = await getOrder(c, id);
  if (order.stage === 'Cancelled') fail(409, 'This order is already cancelled');
  const [result] = await c.db.batch([
    c.db.prepare(`UPDATE orders SET stage = 'Cancelled', cancel_reason = ?, updated_at = ?, updated_by = ?, version = version + 1 WHERE id = ? AND stage <> 'Cancelled'`)
      .bind(reason, now(), c.user.email, id),
    audit(c, 'Cancelled', id, `Was: ${order.stage}`)
  ]);
  if (!changed(result)) fail(409, 'This order is already cancelled');
  if (order.stage === 'Draft') return { email_error: null, emailed: false }; // the office never received a draft
  return { email_error: await mailOrder(c, { ...order, cancel_reason: reason }, await getLines(c, id), 'cancelled', `cancel-${id}`), emailed: true };
}

async function deleteOrder(c, id) {
  await getOrder(c, id);
  await c.db.batch([
    c.db.prepare('DELETE FROM followups WHERE order_id = ?').bind(id),
    c.db.prepare('DELETE FROM order_lines WHERE order_id = ?').bind(id),
    c.db.prepare('DELETE FROM orders WHERE id = ?').bind(id),
    c.db.prepare(`UPDATE audit_log SET detail = '' WHERE order_id = ?`).bind(id),
    audit(c, 'Deleted', id)
  ]);
  return { ok: true };
}

/* ---------- Office tracking ---------- */

async function saveTracking(c, id) {
  const order = await getOrder(c, id);
  if (order.stage === 'Draft') fail(409, 'Confirm the order first');
  if (Number(c.body.version) !== order.version) fail(409, `This order was changed by ${order.updated_by}. The latest is shown now, please make your change again.`, { code: 'STALE' });
  const get = (field, max) => (field in c.body ? clean(c.body[field], max) : order[field] ?? '');
  const next = {};
  const errors = {};
  for (const [field, options] of [['payment_status', PAYMENT_STATUSES], ['package_status', PACKAGE_STATUSES], ['dispatch_status', DISPATCH_STATUSES]]) {
    next[field] = get(field);
    if (!options.includes(next[field])) errors[field] = 'Pick from the list';
  }
  next.dispatch_date = get('dispatch_date');
  if (next.dispatch_date && !isDate(next.dispatch_date)) errors.dispatch_date = 'Pick a date';
  next.invoice_no = get('invoice_no', 60) || null;
  next.tracking_no = get('tracking_no', 100);
  next.remarks = get('remarks', 2000);
  for (const [field, table] of [['payment_mode', 'payment_modes'], ['courier', 'couriers']]) {
    next[field] = get(field);
    if (next[field] && next[field] !== order[field] &&
      !(await c.db.prepare(`SELECT 1 FROM ${table} WHERE name = ? AND active = 1`).bind(next[field]).first())) errors[field] = 'Pick from the list';
  }
  if (Object.keys(errors).length) fail(400, 'Please correct the fields in red', { fields: errors });
  for (const [field, job] of [['payment_verified_by', 'verifier'], ['packed_by', 'packer'], ['dispatched_by', 'dispatcher'], ['refund_handled_by', 'refund']]) {
    next[field] = get(field);
    if (next[field] && next[field] !== order[field]) await needJob(c, next[field], job, field);
  }
  const names = Object.keys(next).filter((n) => (next[n] ?? '') !== (order[n] ?? ''));
  if (!names.length) return orderDetail(c, id);
  const quiet = ['remarks']; // free text may hold patient details, so only its name goes in the history
  const detail = names.map((n) => (quiet.includes(n) ? `${n} changed` : `${n}: ${order[n] || '-'} > ${next[n] || '-'}`)).join('; ');
  try {
    const result = await c.db.prepare(`UPDATE orders SET ${names.map((n) => n + ' = ?').join(', ')}, updated_at = ?, updated_by = ?, version = version + 1
      WHERE id = ? AND version = ?`).bind(...names.map((n) => next[n]), now(), c.user.email, id, order.version).run();
    if (!changed(result)) fail(409, 'This order was changed by someone else just now. The latest is shown.', { code: 'STALE' });
  } catch (error) {
    if (/UNIQUE/i.test(error.message)) fail(400, 'Please correct the fields in red', { fields: { invoice_no: 'This Invoice No is already used on another order' } });
    throw error;
  }
  await audit(c, 'Tracking updated', id, detail).run();
  return orderDetail(c, id);
}

/* ---------- Reorder follow-up ---------- */

async function callList(c) {
  const today = todayIndia();
  const days = await callDays(c);
  const { results } = await c.db.prepare(`SELECT o.id, o.patient_name, o.phone, o.order_date, o.reorder_days, o.entered_by, o.followup_result,
      CAST(julianday(o.order_date) + o.reorder_days - julianday(?1) AS INTEGER) AS days_left, ${REORDER} AS reorder_status,
      (SELECT group_concat(medicine_name || CASE WHEN unit = 'tablets' THEN ' ' || printf('%g', tablets) || ' tablets' ELSE ' x' || printf('%g', strips) END, ', ') FROM order_lines l WHERE l.order_id = o.id) AS medicines,
      (SELECT notes FROM followups f WHERE f.order_id = o.id ORDER BY f.id DESC LIMIT 1) AS last_notes,
      (SELECT created_at FROM followups f WHERE f.order_id = o.id ORDER BY f.id DESC LIMIT 1) AS last_call
    FROM orders o WHERE o.stage = 'Confirmed' AND o.reorder_days IS NOT NULL ORDER BY days_left, o.id`).bind(today, days).all();
  const counts = { Overdue: 0, 'Due - Call Now': 0, Upcoming: 0, Reordered: 0, Closed: 0 };
  for (const r of results) counts[r.reorder_status]++;
  const calls = results.filter((r) => ['Overdue', 'Due - Call Now', 'Upcoming'].includes(r.reorder_status))
    .map((r) => ({ ...r, next_date: addDays(r.order_date, r.reorder_days) }));
  return { counts, calls };
}

async function addFollowup(c, id) {
  const order = await getOrder(c, id);
  if (order.stage !== 'Confirmed') fail(409, 'Calls are logged on confirmed orders only');
  const result = clean(c.body.result);
  const by = clean(c.body.followup_by);
  const errors = {};
  if (!FOLLOWUP_RESULTS.includes(result)) errors.result = 'Pick the result';
  if (!by || !(await c.db.prepare('SELECT 1 FROM staff WHERE name = ? AND active = 1').bind(by).first())) errors.followup_by = 'Pick who called';
  if (Object.keys(errors).length) fail(400, 'Please correct the fields in red', { fields: errors });
  const at = now();
  await c.db.batch([
    c.db.prepare('INSERT INTO followups (order_id, result, followup_by, notes, created_at, created_by) VALUES (?,?,?,?,?,?)')
      .bind(id, result, by, clean(c.body.notes, 1000), at, c.user.email),
    c.db.prepare('UPDATE orders SET followup_result = ?, updated_at = ?, updated_by = ?, version = version + 1 WHERE id = ?').bind(result, at, c.user.email, id),
    audit(c, 'Call logged', id, result)
  ]);
  return { ok: true };
}

/* ---------- Dashboard ---------- */

async function dashboard(c) {
  const from = isDate(c.q.get('from')) ? c.q.get('from') : '2000-01-01';
  const to = isDate(c.q.get('to')) ? c.q.get('to') : '2100-12-31';
  const group = (column) => c.db.prepare(`SELECT CASE WHEN ${column} = '' THEN '(blank)' ELSE ${column} END AS name, COUNT(*) AS orders, SUM(bill_amount) AS value
    FROM orders WHERE stage = 'Confirmed' AND order_date BETWEEN ? AND ? GROUP BY 1 ORDER BY value DESC LIMIT 30`).bind(from, to);
  const when = (test) => `COALESCE(SUM(CASE WHEN ${test} THEN bill_amount END), 0)`;
  const count = (test) => `COALESCE(SUM(CASE WHEN ${test} THEN 1 END), 0)`;
  const ok = `stage = 'Confirmed'`;
  const [totals, byStaff, byDoctor, bySource, medicines] = await c.db.batch([
    c.db.prepare(`SELECT ${when(ok)} AS billed, ${count(ok)} AS confirmed,
      ${when(`${ok} AND payment_status = 'Paid'`)} AS paid, ${count(`${ok} AND payment_status = 'Paid'`)} AS paid_count,
      ${when(`${ok} AND payment_status = 'COD'`)} AS cod, ${count(`${ok} AND payment_status = 'COD'`)} AS cod_count,
      ${when(`${ok} AND payment_status IN ('Pending','Partially Paid')`)} AS awaiting, ${count(`${ok} AND payment_status IN ('Pending','Partially Paid')`)} AS awaiting_count,
      ${when(`stage = 'Draft'`)} AS drafts, ${count(`stage = 'Draft'`)} AS drafts_count,
      ${when(`stage = 'Cancelled'`)} AS cancelled, ${count(`stage = 'Cancelled'`)} AS cancelled_count,
      COALESCE(SUM(CASE WHEN ${ok} THEN discount_total END), 0) AS discount, COALESCE(SUM(CASE WHEN ${ok} THEN medicines_total END), 0) AS gross
      FROM orders WHERE order_date BETWEEN ? AND ?`).bind(from, to),
    group('entered_by'), group('doctor'), group('source'),
    c.db.prepare(`SELECT l.medicine_name AS name, SUM(l.strips) AS strips, SUM(l.line_amount) AS value FROM order_lines l JOIN orders o ON o.id = l.order_id
      WHERE o.stage = 'Confirmed' AND o.order_date BETWEEN ? AND ? GROUP BY l.medicine_name ORDER BY strips DESC, value DESC LIMIT 20`).bind(from, to)
  ]);
  return { totals: totals.results[0], byStaff: byStaff.results, byDoctor: byDoctor.results, bySource: bySource.results, medicines: medicines.results };
}

/* ---------- Owner: lists and settings ---------- */

async function unique(work, message) {
  try { return await work(); } catch (error) { if (/UNIQUE/i.test(error.message)) fail(400, message); throw error; }
}

async function saveListItem(c, table) {
  if (!SIMPLE_LISTS.includes(table)) fail(404, 'Not found');
  const name = clean(c.body.name) || fail(400, 'Type a name');
  const active = c.body.active === false ? 0 : 1;
  await unique(() => (c.body.id
    ? c.db.prepare(`UPDATE ${table} SET name = ?, active = ? WHERE id = ?`).bind(name, active, Number(c.body.id))
    : c.db.prepare(`INSERT INTO ${table} (name, active) VALUES (?, ?)`).bind(name, active)).run(), `"${name}" is already in the list`);
  return { ok: true };
}

const isEmail = (text) => /^[^\s@,<>"]+@[^\s@,<>"]+\.[^\s@,<>"]+$/.test(text);

async function saveStaff(c) {
  const name = clean(c.body.name) || fail(400, 'Type a name');
  const email = clean(c.body.email).toLowerCase() || null;
  if (email && !isEmail(email)) fail(400, 'The e-mail address is not valid');
  const id = Number(c.body.id) || 0;
  const role = c.body.role === 'owner' ? 'owner' : 'staff';
  const active = c.body.active === false ? 0 : 1;
  const jobs = [].concat(c.body.jobs || []).filter((j) => j in JOBS).join(',');
  if (id && id === c.user.id && (role !== 'owner' || !active || email !== c.user.email)) fail(400, 'You cannot remove your own owner access');
  await unique(() => (id
    ? c.db.prepare('UPDATE staff SET name = ?, email = ?, role = ?, jobs = ?, active = ? WHERE id = ?').bind(name, email, role, jobs, active, id)
    : c.db.prepare('INSERT INTO staff (name, email, role, jobs, active) VALUES (?,?,?,?,?)').bind(name, email, role, jobs, active)).run(),
  'That name or e-mail is already used by another staff member');
  await audit(c, 'Staff list changed', null, `staff ${id || 'new'}`).run();
  return { ok: true };
}

function checkMedicine(m) {
  const name = clean(m.name);
  const price = Number(m.price);
  const tabs = isBlank(m.tablets_per_strip) ? null : Number(m.tablets_per_strip);
  if (!name) return { error: 'Type the medicine name' };
  if (isBlank(m.price) || !(price >= 0)) return { error: `${name}: price must be 0 or more` };
  if (tabs !== null && !(tabs > 0)) return { error: `${name}: tablets per strip must be more than 0, or blank` };
  return { name, type: clean(m.type, 30).toUpperCase() || 'TAB', price, tablets_per_strip: tabs, active: m.active === false ? 0 : 1 };
}

async function saveMedicine(c) {
  const m = checkMedicine(c.body);
  if (m.error) fail(400, m.error);
  const values = [m.name, m.type, m.price, m.tablets_per_strip, m.active];
  await unique(() => (c.body.id
    ? c.db.prepare('UPDATE medicines SET name = ?, type = ?, price = ?, tablets_per_strip = ?, active = ? WHERE id = ?').bind(...values, Number(c.body.id))
    : c.db.prepare('INSERT INTO medicines (name, type, price, tablets_per_strip, active) VALUES (?,?,?,?,?)').bind(...values)).run(), `"${m.name}" is already in the list`);
  return { ok: true };
}

async function saveSettings(c) {
  const days = Number(c.body.call_days_before);
  if (isBlank(c.body.call_days_before) || !Number.isInteger(days) || days < 0 || days > 60) fail(400, 'Days must be a whole number from 0 to 60');
  const emails = [].concat(c.body.email_to || []).map((e) => clean(e).toLowerCase()).filter(Boolean);
  if (emails.length > 5) fail(400, 'Up to 5 e-mail addresses');
  const from = clean(c.body.email_from).toLowerCase();
  for (const e of [...emails, from]) if (!isEmail(e)) fail(400, `This e-mail address is not valid: ${e || '(blank sender)'}`);
  const put = (key, value) => c.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value);
  await c.db.batch([put('call_days_before', String(days)), put('email_to', emails.join(',')), put('email_from', from), audit(c, 'Settings changed', null)]);
  return { ok: true };
}

// For a lost phone: every login made up to now stops working.
async function logoutAll(c) {
  await c.db.batch([
    c.db.prepare(`INSERT INTO settings (key, value) VALUES ('logged_out_before', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).bind(String(Math.floor(Date.now() / 1000))),
    audit(c, 'All phones logged out', null)
  ]);
  return { ok: true };
}

async function testEmail(c) {
  const text = 'Order e-mails from Medicine Tracker are working.';
  return { email_error: (await sendEmail(c.env, await getSettings(c), { subject: 'Medicine Tracker test e-mail', html: `<p>${text}</p>`, text }, '')) || null };
}

/* ---------- Owner: import ---------- */

async function importMedicines(c) {
  const items = [].concat(c.body.items || []);
  if (!items.length || items.length > 500) fail(400, 'The file must have 1 to 500 medicines');
  const checked = items.map((m) => ({ ...checkMedicine(m), keep: m.active === undefined }));
  const bad = checked.filter((m) => m.error).map((m) => m.error);
  if (bad.length) fail(400, `Nothing was imported. ${bad.slice(0, 5).join('. ')}`);
  await c.db.prepare(`INSERT INTO medicines (name, type, price, tablets_per_strip, active)
    SELECT value->>'name', value->>'type', value->>'price', value->>'tablets_per_strip', value->>'active' FROM json_each(?1) WHERE true
    ON CONFLICT(name) DO UPDATE SET type = excluded.type, price = excluded.price, tablets_per_strip = excluded.tablets_per_strip
      ${checked[0].keep ? '' : ', active = excluded.active'}`).bind(JSON.stringify(checked)).run();
  return { imported: checked.length };
}

const pick = (value, options, otherwise) => options.find((o) => o.toLowerCase() === clean(value).toLowerCase()) || otherwise;

// Receives up to 50 old orders at a time. Bills are kept exactly as they were in the old workbook.
async function importOrders(c) {
  const items = [].concat(c.body.items || []);
  if (!items.length || items.length > 50) fail(400, 'Send 1 to 50 orders at a time');
  const skipped = [];
  const [ids, invoices] = await c.db.batch([
    c.db.prepare('SELECT id FROM orders WHERE id IN (SELECT value FROM json_each(?))').bind(JSON.stringify(items.map((o) => Number(o.id) || 0))),
    c.db.prepare('SELECT invoice_no FROM orders WHERE invoice_no IN (SELECT value FROM json_each(?))').bind(JSON.stringify(items.map((o) => clean(o.invoice_no, 60)).filter(Boolean)))
  ]);
  const usedIds = new Set(ids.results.map((r) => r.id));
  const usedInvoices = new Set(invoices.results.map((r) => r.invoice_no.toLowerCase()));
  const at = now();
  const orders = [];
  const lines = [];
  for (const o of items) {
    const id = Number(o.id);
    const name = clean(o.patient_name).replace(/\s+/g, ' ');
    const label = Number.isInteger(id) && id > 0 ? orderRef(id) : clean(o.id) || '(no Order Ref)';
    const skip = (why) => skipped.push(`${label}: ${why}`);
    if (!Number.isInteger(id) || id < 1 || id > 9999999) { skip('Order Ref is not like ORD-0001'); continue; }
    if (usedIds.has(id)) { skip('already in the app'); continue; }
    if (!name) { skip('no patient name'); continue; }
    if (!isDate(o.order_date)) { skip('date not understood'); continue; }
    if (isBlank(o.bill_amount) || !(Number(o.bill_amount) >= 0)) { skip('bill amount not understood'); continue; }
    const invoice = clean(o.invoice_no, 60) || null;
    if (invoice && usedInvoices.has(invoice.toLowerCase())) { skip(`Invoice No ${invoice} is already used`); continue; }
    const rows = [].concat(o.lines || []);
    if (rows.some((l) => !clean(l.medicine) || !(Number(l.strips) > 0) || !(Number(l.unit_price) >= 0))) { skip('a medicine line has no name, strips or price'); continue; }
    usedIds.add(id);
    if (invoice) usedInvoices.add(invoice.toLowerCase());
    const days = Number(o.reorder_days);
    const discount = Number(o.discount_total) || 0;
    const delivery = Number(o.delivery_charge) || 0;
    const gross = rows.length ? orderTotals(rows, 0).medicines_total : Number(o.bill_amount) + discount - delivery;
    orders.push({
      id, stage: pick(o.stage, ['Draft', 'Confirmed', 'Cancelled'], 'Confirmed'), patient_name: name, name_key: nameKey(name),
      phone: cleanPhone(o.phone) ?? clean(o.phone, 30), address: clean(o.address, 1000), order_date: o.order_date,
      reorder_days: Number.isInteger(days) && days >= 1 && days <= 365 ? days : null, doctor: clean(o.doctor), source: clean(o.source),
      entered_by: clean(o.entered_by) || '(old record)', instructions: clean(o.instructions, 2000), delivery_charge: delivery,
      medicines_total: gross, discount_total: discount, bill_amount: Number(o.bill_amount), invoice_no: invoice,
      payment_status: pick(o.payment_status, PAYMENT_STATUSES, 'Pending'), payment_mode: clean(o.payment_mode), payment_verified_by: clean(o.payment_verified_by),
      package_status: pick(o.package_status, PACKAGE_STATUSES, 'Not Packed'), packed_by: clean(o.packed_by),
      dispatch_status: pick(o.dispatch_status, DISPATCH_STATUSES, 'Not Dispatched'), dispatched_by: clean(o.dispatched_by),
      dispatch_date: isDate(o.dispatch_date) ? o.dispatch_date : '', courier: clean(o.courier), tracking_no: clean(o.tracking_no, 100),
      refund_handled_by: clean(o.refund_handled_by), remarks: clean(o.remarks, 2000), followup_result: pick(o.followup_result, FOLLOWUP_RESULTS, ''),
      followup_by: clean(o.followup_by), followup_notes: clean(o.followup_notes, 1000),
      created_at: at, created_by: c.user.email, updated_at: at, updated_by: c.user.email
    });
    rows.forEach((l, i) => {
      const strips = Number(l.strips);
      const disc = Math.min(100, Math.max(0, Number(l.disc_pct) || 0));
      const tablets = isBlank(l.tablets) || !(Number(l.tablets) > 0) ? null : Number(l.tablets);
      lines.push({ order_id: id, line_no: i + 1, medicine_name: clean(l.medicine), strips, tablets, unit: l.unit === 'tablets' && tablets ? 'tablets' : 'strips',
        tablets_per_strip: tablets ? roundTo(tablets / strips, 2) : null,
        dosage: clean(l.dosage), unit_price: Number(l.unit_price), disc_pct: disc,
        line_amount: isBlank(l.line_amount) ? lineAmount(strips, l.unit_price, disc) : Number(l.line_amount) });
    });
  }
  if (orders.length) {
    const columns = Object.keys(orders[0]).filter((k) => !['followup_by', 'followup_notes'].includes(k));
    const lineColumns = ['order_id', 'line_no', 'medicine_name', 'strips', 'tablets', 'tablets_per_strip', 'unit', 'dosage', 'unit_price', 'disc_pct', 'line_amount'];
    const from = (names) => names.map((n) => `value->>'${n}'`).join(', ');
    const data = JSON.stringify(orders);
    await c.db.batch([
      c.db.prepare(`INSERT INTO orders (${columns.join(', ')}) SELECT ${from(columns)} FROM json_each(?)`).bind(data),
      c.db.prepare(`INSERT INTO order_lines (${lineColumns.join(', ')}) SELECT ${from(lineColumns)} FROM json_each(?)`).bind(JSON.stringify(lines)),
      c.db.prepare(`INSERT INTO followups (order_id, result, followup_by, notes, created_at, created_by)
        SELECT value->>'id', value->>'followup_result', value->>'followup_by', value->>'followup_notes', value->>'created_at', value->>'created_by'
        FROM json_each(?) WHERE value->>'followup_result' <> ''`).bind(data),
      c.db.prepare(`INSERT INTO audit_log (at, user_email, action, order_id) SELECT value->>'created_at', value->>'created_by', 'Imported', value->>'id' FROM json_each(?)`).bind(data)
    ]);
  }
  return { imported: orders.length, skipped };
}

/* ---------- Owner: patient's right to be deleted ---------- */

async function patientData(c) {
  const key = nameKey(c.body.patient_name) || fail(400, 'Type the patient name');
  const phone = clean(c.body.phone, 30);
  const { results } = await c.db.prepare('SELECT id FROM orders WHERE name_key = ? AND phone = ?').bind(key, phone).all();
  if (c.body.delete !== true) return { orders: results.length };
  const ids = JSON.stringify(results.map((r) => r.id));
  const match = 'IN (SELECT value FROM json_each(?))';
  await c.db.batch([
    c.db.prepare(`DELETE FROM followups WHERE order_id ${match}`).bind(ids),
    c.db.prepare(`DELETE FROM order_lines WHERE order_id ${match}`).bind(ids),
    c.db.prepare(`DELETE FROM orders WHERE id ${match}`).bind(ids),
    c.db.prepare(`UPDATE audit_log SET detail = '' WHERE order_id ${match}`).bind(ids),
    audit(c, 'Patient data deleted', null, `${results.length} orders`)
  ]);
  return { deleted: results.length };
}
