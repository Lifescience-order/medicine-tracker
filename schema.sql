CREATE TABLE IF NOT EXISTS staff (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email TEXT UNIQUE COLLATE NOCASE,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('owner','staff')),
  jobs TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS medicines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  type TEXT NOT NULL DEFAULT 'TAB',
  price REAL NOT NULL CHECK (price >= 0),
  tablets_per_strip REAL,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS dosage_patterns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS doctors (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS sources (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS couriers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS payment_modes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  client_id TEXT UNIQUE,
  submit_id TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  stage TEXT NOT NULL CHECK (stage IN ('Draft','Confirmed','Cancelled')),
  patient_name TEXT NOT NULL,
  name_key TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  order_date TEXT NOT NULL,
  reorder_days INTEGER,
  doctor TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  entered_by TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  delivery_charge REAL NOT NULL DEFAULT 0,
  medicines_total REAL NOT NULL DEFAULT 0,
  discount_total REAL NOT NULL DEFAULT 0,
  bill_amount REAL NOT NULL DEFAULT 0,
  invoice_no TEXT COLLATE NOCASE,
  payment_status TEXT NOT NULL DEFAULT 'Pending',
  payment_mode TEXT NOT NULL DEFAULT '',
  payment_verified_by TEXT NOT NULL DEFAULT '',
  package_status TEXT NOT NULL DEFAULT 'Not Packed',
  packed_by TEXT NOT NULL DEFAULT '',
  dispatch_status TEXT NOT NULL DEFAULT 'Not Dispatched',
  dispatched_by TEXT NOT NULL DEFAULT '',
  dispatch_date TEXT NOT NULL DEFAULT '',
  courier TEXT NOT NULL DEFAULT '',
  tracking_no TEXT NOT NULL DEFAULT '',
  refund_handled_by TEXT NOT NULL DEFAULT '',
  remarks TEXT NOT NULL DEFAULT '',
  cancel_reason TEXT NOT NULL DEFAULT '',
  followup_result TEXT NOT NULL DEFAULT '',
  email_kind TEXT NOT NULL DEFAULT '',
  email_status TEXT NOT NULL DEFAULT '',
  email_error TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  updated_by TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_invoice ON orders(invoice_no) WHERE invoice_no IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_orders_name ON orders(name_key, order_date);
CREATE INDEX IF NOT EXISTS idx_orders_stage_date ON orders(stage, order_date);
CREATE TABLE IF NOT EXISTS order_lines (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  line_no INTEGER NOT NULL,
  medicine_name TEXT NOT NULL,
  strips REAL NOT NULL,
  tablets_per_strip REAL,
  tablets REAL,
  unit TEXT NOT NULL DEFAULT 'strips',
  dosage TEXT NOT NULL DEFAULT '',
  unit_price REAL NOT NULL,
  disc_pct REAL NOT NULL DEFAULT 0,
  line_amount REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lines_order ON order_lines(order_id, line_no);
CREATE TABLE IF NOT EXISTS followups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  result TEXT NOT NULL,
  followup_by TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_followups_order ON followups(order_id);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  user_email TEXT NOT NULL,
  action TEXT NOT NULL,
  order_id INTEGER,
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_order ON audit_log(order_id);
