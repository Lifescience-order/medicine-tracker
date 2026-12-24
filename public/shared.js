// Rules used by BOTH the phone screen and the server, so the numbers always agree.

export const PAYMENT_STATUSES = ['Pending', 'Paid', 'Partially Paid', 'COD', 'Failed', 'Refund Requested', 'Refunded'];
export const PACKAGE_STATUSES = ['Not Packed', 'Packed'];
export const DISPATCH_STATUSES = ['Not Dispatched', 'Dispatched', 'Delivered', 'Returned'];
export const FOLLOWUP_RESULTS = ['Called - Will Reorder', 'No Answer - Call Again', 'Call Later', 'Not Continuing'];
export const OVERALL_STATUSES = ['Draft', 'Awaiting Payment', 'Paid - To Pack', 'Packed - Ready to Dispatch', 'Dispatched',
  'Delivered', 'Returned', 'Payment Failed', 'Refund Requested', 'Refunded', 'Cancelled'];
export const JOBS = {
  sales: 'Sales/Entry', verifier: 'Payment Verifier', packer: 'Packer', dispatcher: 'Dispatcher', refund: 'Refund Handler'
};

// Normal rounding (half goes up), protected from tiny computer-arithmetic errors.
export function roundTo(value, places) {
  const factor = 10 ** places;
  const result = Math.round(Number((value * factor).toFixed(6))) / factor;
  return result === 0 ? 0 : result;
}

export const isBlank = (value) => value === undefined || value === null || String(value).trim() === '';

export function lineAmount(strips, price, disc) {
  return roundTo(Number(strips) * Number(price) * (1 - (Number(disc) || 0) / 100), 2);
}

export function tabletsFor(strips, perStrip) {
  if (isBlank(strips) || !Number(perStrip)) return null;
  return roundTo(Number(strips) * Number(perStrip), 0);
}

// A line is ordered in strips, or in loose tablets (unit = 'tablets'). Money is always worked out from strips.
export function stripsOf(line, perStrip) {
  if (line.unit !== 'tablets') return Number(line.strips);
  return Number(perStrip) > 0 ? Number(line.tablets) / Number(perStrip) : NaN;
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// 25 tablets from strips of 10 = '2 strips + 5 tablets', so the packer knows what to pick.
export function packText(tablets, perStrip) {
  if (!(Number(tablets) > 0) || !(Number(perStrip) > 0)) return '-';
  const full = Math.floor(tablets / perStrip);
  const loose = roundTo(tablets - full * perStrip, 2);
  return [full && count(full, 'strip'), loose && count(loose, 'tablet')].filter(Boolean).join(' + ');
}
// The quantity the way it was ordered.
export const quantityText = (line) => (line.unit === 'tablets' ? count(Number(line.tablets), 'tablet') : count(Number(line.strips), 'strip'));

// lines: [{strips, unit_price, disc_pct}]
export function orderTotals(lines, delivery) {
  let gross = 0;
  let net = 0;
  for (const line of lines) {
    gross += Number(line.strips) * Number(line.unit_price);
    net += lineAmount(line.strips, line.unit_price, line.disc_pct);
  }
  const medicines_total = roundTo(gross, 2);
  const discount_total = roundTo(medicines_total - net, 2);
  const bill_amount = roundTo(medicines_total - discount_total + (Number(delivery) || 0), 0);
  return { medicines_total, discount_total, bill_amount, average_disc: averageDiscount(medicines_total, discount_total) };
}

export function averageDiscount(medicinesTotal, discountTotal) {
  return medicinesTotal > 0 ? roundTo(discountTotal / medicinesTotal * 100, 2) : 0;
}

// Returns 10 digits, '' when blank, or null when the number is not valid.
export function cleanPhone(value) {
  if (isBlank(value)) return '';
  let digits = String(value).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
  return digits.length === 10 ? digits : null;
}

export const nameKey = (name) => String(name || '').trim().replace(/\s+/g, ' ').toLowerCase();

export function isDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text || '')) return false;
  const date = new Date(text + 'T00:00:00Z');
  return !isNaN(date) && date.toISOString().slice(0, 10) === text && text >= '2000-01-01' && text <= '2100-12-31';
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function showDate(iso) {
  if (!iso) return '';
  const [year, month, day] = iso.slice(0, 10).split('-');
  return `${day}-${MONTHS[Number(month) - 1]}-${year}`;
}

export function addDays(iso, days) {
  const date = new Date(iso + 'T00:00:00Z');
  date.setUTCDate(date.getUTCDate() + Number(days));
  return date.toISOString().slice(0, 10);
}

// Today in India, whatever the clock zone of the phone or server.
export const todayIndia = () => new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);

export const money = (value) => '₹' + Number(value || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const rupees = (value) => '₹' + Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 });
export const orderRef = (id) => 'ORD-' + String(id).padStart(4, '0');

export const isEmptyLine = (line) => isBlank(line.medicine) && isBlank(line.strips) && isBlank(line.tablets) && isBlank(line.dosage) && isBlank(line.disc_pct);

// Checks an order. Returns { fieldName: 'message' }. Empty object = all good.
export function checkOrder(order, confirming) {
  const errors = {};
  if (isBlank(order.patient_name)) errors.patient_name = 'Type the patient name';
  if (!isDate(order.order_date)) errors.order_date = 'Pick a date';
  if (isBlank(order.entered_by)) errors.entered_by = 'Pick who entered this order';
  if (cleanPhone(order.phone) === null) errors.phone = 'Phone must be 10 digits';
  if (!isBlank(order.delivery_charge) && !(Number(order.delivery_charge) >= 0)) errors.delivery_charge = 'Type 0 or more';
  const days = Number(order.reorder_days);
  if (isBlank(order.reorder_days)) {
    if (confirming) errors.reorder_days = 'Needed to confirm: how many days will this last?';
  } else if (!Number.isInteger(days) || days < 1 || days > 365) {
    errors.reorder_days = 'Type a whole number from 1 to 365';
  }
  let filled = 0;
  (order.lines || []).forEach((line, index) => {
    if (isEmptyLine(line)) return;
    filled++;
    if (isBlank(line.medicine)) errors[`line.${index}.medicine`] = 'Pick a medicine';
    if (line.unit === 'tablets') {
      if (!(Number(line.tablets) > 0) || !Number.isInteger(Number(line.tablets))) errors[`line.${index}.tablets`] = 'Type whole tablets (1 or more)';
    } else if (!(Number(line.strips) > 0)) errors[`line.${index}.strips`] = 'Type strips (more than 0)';
    if (!isBlank(line.disc_pct) && !(Number(line.disc_pct) >= 0 && Number(line.disc_pct) <= 100)) {
      errors[`line.${index}.disc_pct`] = 'Type 0 to 100';
    }
  });
  if (!filled) errors.lines = 'Add at least one medicine with a quantity';
  return errors;
}
