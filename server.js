const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
// PIN sirf Render ke Environment Variables se aayega, code mein kabhi na likhein
const ADMIN_PIN = String(process.env.ADMIN_PIN || '').trim();
const STAFF_PIN = String(process.env.STAFF_PIN || '').trim();
if (!ADMIN_PIN) console.warn('WARNING: ADMIN_PIN set nahi hai, Admin login band rahega.');
if (!STAFF_PIN) console.warn('WARNING: STAFF_PIN set nahi hai, Staff login band rahega.');

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const SUPABASE_BUCKET = process.env.SUPABASE_BUCKET || 'csc-files';
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);

const UPLOAD_DIR = path.join(__dirname, 'uploads');
const DATA_DIR = path.join(__dirname, 'data');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const CUSTOMERS_FILE = path.join(DATA_DIR, 'customers.json');
const SERVICES_FILE = path.join(DATA_DIR, 'services.json');

const DEFAULT_CONFIG = {
  id: 'CONFIG_SERVICES',
  printRates: { bw: 5, color: 10, photo: 30 },
  services: [
    { id: 'svc_1', icon: '📜', name: 'Jati / Aay / Niwas Praman Patra', shortName: 'Jati / Aay / Niwas', desc: 'Caste, Income, Residence', rate: 100, rateLabel: 'Rate: ₹100', showCasteForm: true },
    { id: 'svc_2', icon: '💳', name: 'PAN Card (New / Correction)', shortName: 'PAN Card', desc: 'Naya / Sudhar', rate: 200, rateLabel: 'Rate: ₹200', showCasteForm: false },
    { id: 'svc_3', icon: '🪪', name: 'Ration / Voter / Ayushman Card', shortName: 'Ration / Ayushman', desc: 'Voter ID / E-Shram', rate: 100, rateLabel: 'Rate: ₹100', showCasteForm: false },
    { id: 'svc_4', icon: '📝', name: 'Online Exam / Job Form Fillup', shortName: 'Online Form', desc: 'Exam, Scholarship, Job', rate: 120, rateLabel: 'Rate: ₹120 + Fee', showCasteForm: false },
    { id: 'svc_5', icon: '🚆', name: 'Ticket Booking (Train / Flight)', shortName: 'Ticket Booking', desc: 'Train / Bus / Flight', rate: 50, rateLabel: 'Charge: ₹50 + Ticket', showCasteForm: false },
    { id: 'svc_6', icon: '🏦', name: 'Banking / PM Kisan / Bill Pay', shortName: 'Banking / Bill', desc: 'PM Kisan, Bijli, KYC', rate: 50, rateLabel: 'Rate: ₹50', showCasteForm: false },
    { id: 'svc_7', icon: '🚗', name: 'Passport / Driving License', shortName: 'DL / Passport', desc: 'Apply & Appointment', rate: 300, rateLabel: 'Service: ₹300 + Govt Fee', showCasteForm: false },
    { id: 'svc_8', icon: '⚡', name: 'Anya CSC Seva (Other)', shortName: 'Anya Kaam', desc: 'Koi aur digital seva', rate: 80, rateLabel: 'Starting: ₹80', showCasteForm: false }
  ]
};

if (!USE_SUPABASE) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(ORDERS_FILE)) fs.writeFileSync(ORDERS_FILE, '[]', 'utf8');
  if (!fs.existsSync(CUSTOMERS_FILE)) fs.writeFileSync(CUSTOMERS_FILE, '[]', 'utf8');
  if (!fs.existsSync(SERVICES_FILE)) fs.writeFileSync(SERVICES_FILE, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf8');
}

app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});
app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Sirf in file types ko upload karne dein (HTML/SVG/JS jaisi khatarnak files band)
const FILE_TYPES = {
  '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.gif': 'image/gif', '.bmp': 'image/bmp', '.heic': 'image/heic', '.heif': 'image/heif',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.txt': 'text/plain; charset=utf-8'
};
const INLINE_EXT = ['.pdf', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'];
const extOf = name => path.extname(String(name || '')).toLowerCase();

const upload = multer({
  fileFilter: (req, file, cb) => {
    if (FILE_TYPES[extOf(file.originalname)]) return cb(null, true);
    const err = new Error('Ye file type allowed nahi hai. PDF, Photo, Word, Excel ya PowerPoint bhejein.');
    err.status = 400;
    cb(err);
  },
  storage: USE_SUPABASE
    ? multer.memoryStorage()
    : multer.diskStorage({
        destination: (req, file, cb) => cb(null, UPLOAD_DIR),
        filename: (req, file, cb) => {
          const safeExt = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '');
          cb(null, `${Date.now()}-${Math.round(Math.random() * 1e6)}${safeExt}`);
        }
      }),
  limits: { fileSize: 20 * 1024 * 1024 }
});

function readLocalJSON(filePath, fallback = []) {
  try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); }
  catch { return fallback; }
}
function writeLocalJSON(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}
function safeParseJSON(str, fallback = null) {
  try { return str ? JSON.parse(str) : fallback; }
  catch { return fallback; }
}

async function sbFetch(endpoint, options = {}) {
  return fetch(`${SUPABASE_URL}${endpoint}`, {
    ...options,
    headers: {
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${SUPABASE_KEY}`,
      ...(options.headers || {})
    }
  });
}

// SERVICES & RATES CONFIG (Stored in Supabase csc_orders with id=CONFIG_SERVICES or local services.json)
async function dbGetServicesConfig() {
  if (!USE_SUPABASE) {
    const cfg = readLocalJSON(SERVICES_FILE, null);
    return cfg && Array.isArray(cfg.services) ? cfg : DEFAULT_CONFIG;
  }
  const res = await sbFetch(`/rest/v1/csc_orders?id=eq.CONFIG_SERVICES&select=data&limit=1`);
  if (!res.ok) return DEFAULT_CONFIG;
  const rows = await res.json();
  if (rows[0] && rows[0].data && Array.isArray(rows[0].data.services)) {
    return rows[0].data;
  }
  return DEFAULT_CONFIG;
}

async function dbSaveServicesConfig(cfg) {
  const nowIso = new Date().toISOString();
  const payload = {
    id: 'CONFIG_SERVICES',
    printRates: cfg.printRates || DEFAULT_CONFIG.printRates,
    services: Array.isArray(cfg.services) ? cfg.services : DEFAULT_CONFIG.services,
    updatedAt: nowIso
  };
  if (!USE_SUPABASE) {
    writeLocalJSON(SERVICES_FILE, payload);
    return payload;
  }
  const res = await sbFetch('/rest/v1/csc_orders?on_conflict=id', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal'
    },
    body: JSON.stringify({
      id: 'CONFIG_SERVICES',
      token_id: 'SYSTEM_CONFIG',
      phone: 'SYSTEM',
      customer_email: '',
      status: 'SYSTEM',
      data: payload,
      created_at: nowIso
    })
  });
  if (!res.ok) throw new Error('Services save error: ' + await res.text());
  return payload;
}

async function dbGetAllOrders() {
  if (!USE_SUPABASE) return readLocalJSON(ORDERS_FILE, []);
  const all = [];
  const size = 500;
  for (let offset = 0; offset < 20000; offset += size) {
    const res = await sbFetch(`/rest/v1/csc_orders?id=neq.CONFIG_SERVICES&select=data&order=created_at.desc&limit=${size}&offset=${offset}`);
    if (!res.ok) throw new Error('Supabase orders read error: ' + await res.text());
    const rows = await res.json();
    all.push(...rows.map(r => r.data).filter(o => o && o.id !== 'CONFIG_SERVICES'));
    if (rows.length < size) break;
  }
  return all;
}

async function dbGetOrderById(id) {
  if (id === 'CONFIG_SERVICES') return null;
  if (!USE_SUPABASE) return readLocalJSON(ORDERS_FILE, []).find(o => o.id === id) || null;
  const res = await sbFetch(`/rest/v1/csc_orders?id=eq.${encodeURIComponent(id)}&select=data&limit=1`);
  if (!res.ok) return null;
  const rows = await res.json();
  return rows[0] ? rows[0].data : null;
}

async function dbGetOrderByToken(token) {
  const t = String(token || '').trim().toUpperCase();
  if (!/^SC-\d{1,9}$/.test(t)) return null;
  if (!USE_SUPABASE) return readLocalJSON(ORDERS_FILE, []).find(o => (o.tokenId || '').toUpperCase() === t) || null;
  const res = await sbFetch(`/rest/v1/csc_orders?id=neq.CONFIG_SERVICES&token_id=eq.${t}&select=data&limit=1`);
  if (!res.ok) return null;
  const rows = await res.json();
  return rows[0] ? rows[0].data : null;
}

async function dbInsertOrder(order) {
  if (!USE_SUPABASE) {
    const orders = readLocalJSON(ORDERS_FILE, []);
    orders.unshift(order);
    writeLocalJSON(ORDERS_FILE, orders);
    return;
  }
  const res = await sbFetch('/rest/v1/csc_orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      id: order.id,
      token_id: order.tokenId,
      phone: order.phone,
      customer_email: order.customerEmail || '',
      status: order.status,
      data: order,
      created_at: order.createdAt
    })
  });
  if (!res.ok) throw new Error('Supabase insert error: ' + await res.text());
}

async function dbUpdateOrder(order) {
  if (!USE_SUPABASE) {
    const orders = readLocalJSON(ORDERS_FILE, []);
    const idx = orders.findIndex(o => o.id === order.id);
    if (idx !== -1) {
      orders[idx] = order;
      writeLocalJSON(ORDERS_FILE, orders);
    }
    return;
  }
  const res = await sbFetch(`/rest/v1/csc_orders?id=eq.${encodeURIComponent(order.id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({ status: order.status, data: order })
  });
  if (!res.ok) throw new Error('Supabase update error: ' + await res.text());
}

async function dbDeleteOrder(id) {
  if (id === 'CONFIG_SERVICES') return;
  if (!USE_SUPABASE) {
    const orders = readLocalJSON(ORDERS_FILE, []).filter(o => o.id !== id);
    writeLocalJSON(ORDERS_FILE, orders);
    return;
  }
  const res = await sbFetch(`/rest/v1/csc_orders?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
  if (!res.ok) throw new Error('Supabase delete error: ' + await res.text());
}

// Search sirf poore Token, 10 digit Mobile ya poore Email se hoga
function parseTrackQuery(raw) {
  const q = String(raw || '').trim();
  if (/^SC-\d{1,9}$/i.test(q)) return { type: 'token', value: q.toUpperCase() };
  if (/^[+\d\s-]+$/.test(q)) {
    const phone = normalizePhone(q);
    if (phone) return { type: 'phone', value: phone };
  }
  if (/^[^\s@*%(),"]+@[^\s@*%(),"]+\.[^\s@*%(),"]+$/.test(q)) return { type: 'email', value: q.toLowerCase() };
  return null;
}

async function dbTrackOrders({ type, value }) {
  if (!USE_SUPABASE) {
    return readLocalJSON(ORDERS_FILE, []).filter(o =>
      (type === 'token' && String(o.tokenId || '').toUpperCase() === value) ||
      (type === 'phone' && normalizePhone(o.phone) === value) ||
      (type === 'email' && String(o.customerEmail || '').toLowerCase() === value)
    ).slice(0, 50);
  }
  const filter = type === 'token' ? `token_id=eq.${value}`
    : type === 'phone' ? `phone=in.(${value},91${value},%2B91${value},0${value})`
    : `customer_email=eq.${encodeURIComponent(value)}`;
  const res = await sbFetch(`/rest/v1/csc_orders?id=neq.CONFIG_SERVICES&${filter}&select=data&order=created_at.desc&limit=50`);
  if (!res.ok) throw new Error('Search error');
  return (await res.json()).map(r => r.data);
}

async function dbFindCustomer(email, phone) {
  if (!USE_SUPABASE) {
    return readLocalJSON(CUSTOMERS_FILE, []).find(c =>
      (email && c.email === email) || (phone && c.phone === phone)
    ) || null;
  }
  const conds = [];
  if (email) conds.push(`email.eq.${encodeURIComponent(email.replace(/[(),*%]/g, ''))}`);
  if (phone) conds.push(`phone.eq.${encodeURIComponent(phone.replace(/[(),]/g, ''))}`);
  if (!conds.length) return null;
  const res = await sbFetch(`/rest/v1/csc_customers?or=(${conds.join(',')})&select=data&limit=1`);
  if (!res.ok) return null;
  const rows = await res.json();
  return rows[0] ? rows[0].data : null;
}

async function dbFindCustomerByIdentifier(identifier) {
  if (!USE_SUPABASE) {
    return readLocalJSON(CUSTOMERS_FILE, []).find(c =>
      (c.email && c.email.toLowerCase() === identifier) || (c.phone && c.phone === identifier)
    ) || null;
  }
  const clean = identifier.replace(/[(),*%]/g, '');
  if (!clean) return null;
  const enc = encodeURIComponent(clean);
  const res = await sbFetch(`/rest/v1/csc_customers?or=(email.eq.${enc},phone.eq.${enc})&select=data&limit=1`);
  if (!res.ok) return null;
  const rows = await res.json();
  return rows[0] ? rows[0].data : null;
}

async function dbInsertCustomer(customer) {
  if (!USE_SUPABASE) {
    const customers = readLocalJSON(CUSTOMERS_FILE, []);
    customers.push(customer);
    writeLocalJSON(CUSTOMERS_FILE, customers);
    return;
  }
  const res = await sbFetch('/rest/v1/csc_customers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify({
      id: customer.id,
      email: customer.email || '',
      phone: customer.phone || '',
      data: customer,
      created_at: customer.createdAt
    })
  });
  if (!res.ok) throw new Error('Customer save error: ' + await res.text());
}

async function uploadFilesToStore(files) {
  const result = [];
  for (const f of files || []) {
    if (!USE_SUPABASE) {
      result.push({
        storedName: f.filename,
        originalName: f.originalname,
        mimetype: f.mimetype,
        size: f.size
      });
    } else {
      const safeExt = path.extname(f.originalname).replace(/[^a-zA-Z0-9.]/g, '');
      const storedName = `${Date.now()}-${Math.round(Math.random() * 1e6)}${safeExt}`;
      const upRes = await sbFetch(`/storage/v1/object/${SUPABASE_BUCKET}/${encodeURIComponent(storedName)}`, {
        method: 'POST',
        headers: { 'Content-Type': f.mimetype || 'application/octet-stream' },
        body: f.buffer
      });
      if (!upRes.ok) throw new Error('File upload failed: ' + await upRes.text());
      result.push({ storedName, originalName: f.originalname, mimetype: f.mimetype, size: f.size });
    }
  }
  return result;
}

async function sendFileFromStore(res, storedName, originalName, asDownload) {
  const safeName = path.basename(storedName);
  const dispName = String(originalName || safeName).replace(/[^\x20-\x7E]|["\\]/g, '_');
  const ext = extOf(safeName);
  const contentType = FILE_TYPES[ext] || 'application/octet-stream';
  const disposition = !asDownload && INLINE_EXT.includes(ext) ? 'inline' : 'attachment';
  const headers = {
    'Content-Type': contentType,
    'Content-Disposition': `${disposition}; filename="${dispName}"; filename*=UTF-8''${encodeURIComponent(originalName || safeName)}`,
    'Cache-Control': 'private, no-store'
  };

  if (!USE_SUPABASE) {
    const filePath = path.join(UPLOAD_DIR, safeName);
    if (!fs.existsSync(filePath)) return res.status(404).send('File not found');
    res.set(headers);
    return res.sendFile(filePath);
  }

  const dlRes = await sbFetch(`/storage/v1/object/${SUPABASE_BUCKET}/${encodeURIComponent(safeName)}`);
  if (!dlRes.ok) return res.status(404).send('File not found');
  const buf = Buffer.from(await dlRes.arrayBuffer());
  res.set(headers);
  res.send(buf);
}

async function deleteFileFromStore(storedName) {
  const safeName = path.basename(storedName);
  if (!USE_SUPABASE) {
    const filePath = path.join(UPLOAD_DIR, safeName);
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    return;
  }
  await sbFetch(`/storage/v1/object/${SUPABASE_BUCKET}/${encodeURIComponent(safeName)}`, { method: 'DELETE' });
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const [salt, origHash] = String(stored || '').split(':');
  if (!salt || !origHash) return false;
  const hashBuf = crypto.scryptSync(String(password), salt, 64);
  const origBuf = Buffer.from(origHash, 'hex');
  if (hashBuf.length !== origBuf.length) return false;
  return crypto.timingSafeEqual(hashBuf, origBuf);
}

function normalizePhone(p) {
  let d = String(p || '').replace(/\D/g, '');
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d.length === 10 ? d : '';
}

// Rate limit (server memory mein)
const hits = new Map();
function recentHits(key, windowMs) {
  const list = (hits.get(key) || []).filter(t => Date.now() - t < windowMs);
  hits.set(key, list);
  return list;
}
setInterval(() => {
  for (const [k, list] of hits) if (!list.length || Date.now() - list[list.length - 1] > 3600000) hits.delete(k);
}, 600000).unref();

const FAIL_WINDOW = 15 * 60000;
const isLocked = req => recentHits('fail:' + req.ip, FAIL_WINDOW).length >= 10;
const addFail = req => recentHits('fail:' + req.ip, FAIL_WINDOW).push(Date.now());
const LOCK_MSG = 'Bahut baar galat PIN/Password. 15 minute baad koshish karein.';

function limit(name, max, windowMs) {
  return (req, res, next) => {
    const list = recentHits(`${name}:${req.ip}`, windowMs);
    if (list.length >= max) return res.status(429).json({ success: false, message: 'Bahut zyada requests. Thodi der baad koshish karein.' });
    list.push(Date.now());
    next();
  };
}

function samePin(given, real) {
  if (!real) return false;
  const h = v => crypto.createHash('sha256').update(String(v)).digest();
  return crypto.timingSafeEqual(h(given), h(real));
}

// File links ke liye secure cookie, taaki PIN URL mein na jaaye
const SESSION_SECRET = crypto.randomBytes(32);
const SESSION_MS = 12 * 60 * 60000;
const sign = exp => crypto.createHmac('sha256', SESSION_SECRET).update(String(exp)).digest('hex');
function setAdminCookie(req, res) {
  const exp = Date.now() + SESSION_MS;
  res.setHeader('Set-Cookie', `csc_admin=${exp}.${sign(exp)}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${req.secure ? '; Secure' : ''}`);
}
function hasAdminCookie(req) {
  const m = /(?:^|;\s*)csc_admin=(\d+)\.([a-f0-9]{64})/.exec(req.headers.cookie || '');
  if (!m || Number(m[1]) < Date.now()) return false;
  return crypto.timingSafeEqual(Buffer.from(m[2]), Buffer.from(sign(m[1])));
}

function requireAdmin(req, res, next) {
  const pin = req.headers['x-admin-pin'];
  if (!pin) {
    if (req.method === 'GET' && hasAdminCookie(req)) return next();
    return res.status(401).json({ success: false, message: 'Admin login zaroori hai.' });
  }
  if (isLocked(req)) return res.status(429).json({ success: false, message: LOCK_MSG });
  if (!samePin(pin, ADMIN_PIN)) {
    addFail(req);
    return res.status(401).json({ success: false, message: 'Galat Admin PIN!' });
  }
  setAdminCookie(req, res);
  next();
}

app.post('/api/admin/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'csc_admin=; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=0');
  res.json({ success: true });
});

// Payment ledger: kab, kitna, kis mode se jama hua
const verifiedPaid = o => (o.paymentStatus === 'Pending Verify' ? 0 : Number(o.paidAmount) || 0);
function ensureLedger(o) {
  if (Array.isArray(o.payments)) return;
  const amt = verifiedPaid(o);
  o.payments = amt ? [{ amount: amt, mode: o.paymentMode || 'Cash', at: o.createdAt }] : [];
}

// Ek time par ek hi naya order, taaki do customer ko same Token na mile
let orderQueue = Promise.resolve();
function withOrderLock(fn) {
  const run = orderQueue.then(fn);
  orderQueue = run.catch(() => {});
  return run;
}

// ======================================================
// SERVICES & RATES API
// ======================================================
app.get('/api/services', async (req, res) => {
  try {
    const cfg = await dbGetServicesConfig();
    res.json({ success: true, printRates: cfg.printRates, services: cfg.services });
  } catch (err) {
    res.json({ success: true, printRates: DEFAULT_CONFIG.printRates, services: DEFAULT_CONFIG.services });
  }
});

app.put('/api/admin/services', requireAdmin, async (req, res) => {
  try {
    const { printRates, services } = req.body || {};
    if (!Array.isArray(services) || !services.length) {
      return res.status(400).json({ success: false, message: 'Kam se kam ek service honi zaroori hai.' });
    }
    const cleaned = {
      printRates: {
        bw: Math.max(1, Number(printRates && printRates.bw) || 5),
        color: Math.max(1, Number(printRates && printRates.color) || 10),
        photo: Math.max(1, Number(printRates && printRates.photo) || 30)
      },
      services: services.map((s, idx) => {
        const rate = Math.max(0, Number(s.rate) || 0);
        const name = String(s.name || 'CSC Service').trim();
        return {
          id: String(s.id || ('svc_' + Date.now() + '_' + idx)),
          icon: String(s.icon || '⚡').trim().slice(0, 8),
          name,
          shortName: String(s.shortName || name).trim().slice(0, 32),
          desc: String(s.desc || '').trim().slice(0, 60),
          rate,
          rateLabel: String(s.rateLabel || `Rate: ₹${rate}`).trim().slice(0, 40),
          showCasteForm: Boolean(s.showCasteForm)
        };
      })
    };
    const saved = await dbSaveServicesConfig(cleaned);
    res.json({ success: true, printRates: saved.printRates, services: saved.services });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ======================================================
// CUSTOMER SIGNUP & LOGIN
// ======================================================
app.post('/api/customer/signup', limit('signup', 10, 3600000), async (req, res) => {
  try {
    const name = String((req.body && req.body.name) || '').trim();
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    const phone = String((req.body && req.body.phone) || '').trim();
    const password = String((req.body && req.body.password) || '').trim();

    if (!name || (!email && !phone) || password.length < 4) {
      return res.status(400).json({ success: false, message: 'Naam, Email/Mobile aur kam se kam 4 digit password daalein.' });
    }
    const exists = await dbFindCustomer(email, phone);
    if (exists) {
      return res.status(409).json({ success: false, message: 'Is Email ya Mobile se account pehle se bana hai. Login karein.' });
    }
    const newCustomer = {
      id: 'cust_' + Date.now(),
      name,
      email,
      phone,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString()
    };
    await dbInsertCustomer(newCustomer);
    res.json({
      success: true,
      customer: { id: newCustomer.id, name: newCustomer.name, email: newCustomer.email, phone: newCustomer.phone }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/customer/login', async (req, res) => {
  try {
    const identifier = String((req.body && req.body.identifier) || '').trim().toLowerCase();
    const password = String((req.body && req.body.password) || '').trim();
    if (!identifier || !password) {
      return res.status(400).json({ success: false, message: 'Email/Mobile aur Password daalein.' });
    }
    if (isLocked(req)) return res.status(429).json({ success: false, message: LOCK_MSG });
    const user = await dbFindCustomerByIdentifier(identifier);
    if (!user || !verifyPassword(password, user.passwordHash)) {
      addFail(req);
      return res.status(401).json({ success: false, message: 'Galat Email/Mobile ya Password!' });
    }
    res.json({
      success: true,
      customer: { id: user.id, name: user.name, email: user.email, phone: user.phone }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

// ======================================================
// ORDERS & TRACKING
// ======================================================
app.post('/api/orders', limit('order', 30, 3600000), upload.array('files', 5), async (req, res) => {
  try {
    const body = req.body || {};
    const customerName = (body.customerName || '').trim();
    const phone = normalizePhone(body.phone);
    if (!customerName || !phone) {
      return res.status(400).json({ success: false, message: 'Naam aur sahi 10 digit Mobile Number zaroori hai.' });
    }

    const newOrder = await withOrderLock(async () => {

    const orders = await dbGetAllOrders();
    const maxNum = orders.reduce((max, o) => {
      const n = parseInt((o.tokenId || '').replace('SC-', ''), 10);
      return !isNaN(n) && n > max ? n : max;
    }, 1000);

    const tokenId = `SC-${maxNum + 1}`;
    const uploadedFiles = await uploadFilesToStore(req.files || []);
    const estAmt = Math.max(0, Number(body.estimatedAmount) || 0);
    const utr = (body.utr || '').trim();

    const newOrder = {
      id: Date.now().toString(),
      tokenId,
      billNo: `INV-${tokenId}`,
      orderType: body.orderType === 'service' ? 'service' : 'print',
      customerName,
      phone,
      customerEmail: (body.customerEmail || '').trim().toLowerCase(),
      serviceName: (body.serviceName || 'Document Print').trim(),
      printColor: body.printColor || '',
      paperSize: body.paperSize || '',
      printSides: body.printSides || '',
      copies: body.copies || '1',
      pages: body.pages || '1',
      deliveryMode: body.deliveryMode || 'Shop Pickup',
      notes: (body.notes || '').trim(),
      fullAddress: safeParseJSON(body.fullAddress, null),
      serviceDetails: safeParseJSON(body.serviceDetails, null),
      estimatedAmount: estAmt,
      paidAmount: utr && estAmt > 0 ? estAmt : 0,
      paymentStatus: utr ? 'Pending Verify' : 'Unpaid',
      paymentMode: utr ? 'UPI' : 'Cash / Shop',
      utr,
      files: uploadedFiles,
      completedFiles: [],
      payments: [],
      status: 'Pending',
      createdAt: new Date().toISOString(),
      completedAt: null
    };

    await dbInsertOrder(newOrder);
    return newOrder;
    });

    res.json({
      success: true,
      order: {
        tokenId: newOrder.tokenId,
        billNo: newOrder.billNo,
        customerName: newOrder.customerName,
        phone: newOrder.phone,
        serviceName: newOrder.serviceName,
        estimatedAmount: newOrder.estimatedAmount,
        status: newOrder.status,
        createdAt: newOrder.createdAt
      }
    });
  } catch (err) {
    res.status(500).json({ success: false, message: 'Server error: ' + err.message });
  }
});

app.get('/api/orders/track', limit('track', 60, FAIL_WINDOW), async (req, res) => {
  try {
    const rawQuery = (req.query.query || '').trim();
    if (!rawQuery) {
      return res.status(400).json({ success: false, message: 'Token ID, Mobile Number ya Email daalein.' });
    }
    const query = parseTrackQuery(rawQuery);
    if (!query) return res.status(400).json({ success: false, message: 'Poora Token (jaise SC-1001), 10 digit Mobile ya poora Email daalein.' });
    const matched = await dbTrackOrders(query);
    const cleanList = matched.map(o => ({
      tokenId: o.tokenId,
      billNo: o.billNo || `INV-${o.tokenId}`,
      customerName: o.customerName,
      phone: o.phone,
      orderType: o.orderType,
      serviceName: o.serviceName,
      estimatedAmount: o.estimatedAmount || 0,
      paidAmount: o.paidAmount !== undefined ? o.paidAmount : (o.paymentStatus === 'Paid' ? (o.estimatedAmount || 0) : 0),
      paymentStatus: o.paymentStatus || (o.utr ? 'Pending Verify' : 'Unpaid'),
      paymentMode: o.paymentMode || (o.utr ? 'UPI' : 'Cash / Shop'),
      utr: o.utr || '',
      fullAddress: o.fullAddress || null,
      status: o.status,
      deliveryMode: o.deliveryMode,
      createdAt: o.createdAt,
      completedAt: o.completedAt || null,
      completedFiles: (o.completedFiles || []).map(cf => ({
        storedName: cf.storedName,
        originalName: cf.originalName,
        url: `/api/orders/completed-file/${encodeURIComponent(cf.storedName)}?token=${encodeURIComponent(o.tokenId)}`
      }))
    }));

    res.json({ success: true, orders: cleanList });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/orders/completed-file/:filename', limit('file', 60, FAIL_WINDOW), async (req, res) => {
  try {
    const safeName = path.basename(req.params.filename);
    const token = String(req.query.token || '').trim().toUpperCase();
    if (!token) return res.status(400).send('Token Number zaroori hai.');
    const order = await dbGetOrderByToken(token);
    if (!order) return res.status(404).send('Order nahi mila.');
    const fileMeta = (order.completedFiles || []).find(f => f.storedName === safeName);
    if (!fileMeta) return res.status(403).send('File access allowed nahi hai.');
    await sendFileFromStore(res, safeName, fileMeta.originalName || safeName, req.query.view !== '1');
  } catch (err) {
    res.status(500).send('Error: ' + err.message);
  }
});

// ADMIN ROUTES
app.get('/api/admin/orders', requireAdmin, async (req, res) => {
  try {
    res.json({ success: true, orders: await dbGetAllOrders() });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.patch('/api/admin/orders/:id', requireAdmin, async (req, res) => {
  try {
    const order = await dbGetOrderById(req.params.id);
    if (!order) return res.status(404).json({ success: false, message: 'Order nahi mila.' });

    const body = req.body || {};
    const allowed = (v, list) => v === undefined || v === '' || list.includes(v);
    if (!allowed(body.status, ['Pending', 'Processing', 'Ready', 'Completed', 'Cancelled']) ||
        !allowed(body.paymentStatus, ['Unpaid', 'Pending Verify', 'Partial', 'Paid']) ||
        !allowed(body.paymentMode, ['Cash', 'UPI', 'Cash + UPI', 'Cash / Shop'])) {
      return res.status(400).json({ success: false, message: 'Galat status ya payment value.' });
    }

    ensureLedger(order);
    const paidBefore = verifiedPaid(order);

    if (body.status) {
      order.status = body.status;
      if ((body.status === 'Completed' || body.status === 'Ready') && !order.completedAt) {
        order.completedAt = new Date().toISOString();
      }
    }
    if (body.estimatedAmount !== undefined) order.estimatedAmount = Math.max(0, Number(body.estimatedAmount) || 0);
    if (body.paidAmount !== undefined) order.paidAmount = Math.max(0, Number(body.paidAmount) || 0);
    if (body.paymentStatus) {
      order.paymentStatus = body.paymentStatus;
      if (body.paymentStatus === 'Paid' && !order.paidAmount) order.paidAmount = order.estimatedAmount || 0;
    }
    if (body.paymentMode) order.paymentMode = body.paymentMode;

    const diff = verifiedPaid(order) - paidBefore;
    if (diff) order.payments.push({ amount: diff, mode: order.paymentMode || 'Cash', at: new Date().toISOString() });

    await dbUpdateOrder(order);
    res.json({ success: true, order });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.post('/api/admin/orders/:id/completed', requireAdmin, upload.array('files', 5), async (req, res) => {
  try {
    const order = await dbGetOrderById(req.params.id);
    if (!order) return res.status(404).json({ success: false, message: 'Order nahi mila.' });
    const newFiles = (await uploadFilesToStore(req.files || [])).map(f => ({
      ...f,
      uploadedAt: new Date().toISOString()
    }));
    if (!newFiles.length) return res.status(400).json({ success: false, message: 'Kam se kam ek PDF/File chunein.' });
    order.completedFiles = [...(order.completedFiles || []), ...newFiles];
    order.status = 'Completed';
    if (!order.completedAt) order.completedAt = new Date().toISOString();
    await dbUpdateOrder(order);
    res.json({ success: true, order });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/orders/:id/completed/:filename', requireAdmin, async (req, res) => {
  try {
    const order = await dbGetOrderById(req.params.id);
    if (!order) return res.status(404).json({ success: false, message: 'Order nahi mila.' });
    const safeName = path.basename(req.params.filename);
    order.completedFiles = (order.completedFiles || []).filter(f => f.storedName !== safeName);
    await deleteFileFromStore(safeName);
    await dbUpdateOrder(order);
    res.json({ success: true, order });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.delete('/api/admin/orders/:id', requireAdmin, async (req, res) => {
  try {
    const order = await dbGetOrderById(req.params.id);
    if (!order) return res.status(404).json({ success: false, message: 'Order nahi mila.' });
    for (const f of [...(order.files || []), ...(order.completedFiles || [])]) {
      await deleteFileFromStore(f.storedName);
    }
    await dbDeleteOrder(req.params.id);
    res.json({ success: true });
  } catch (err) {
    res.status(500).json({ success: false, message: err.message });
  }
});

app.get('/api/admin/files/:filename', requireAdmin, async (req, res) => {
  try {
    await sendFileFromStore(res, req.params.filename, req.query.name || req.params.filename, req.query.download === '1');
  } catch (err) {
    res.status(500).send('Error: ' + err.message);
  }
});

// SAFE STAFF CHAT BOX API
let staffChatStore = [];
setInterval(() => {
  const now = Date.now();
  staffChatStore = staffChatStore.filter(m => m.expiresAt > now);
}, 60000);

function getChatRole(pin) {
  if (samePin(pin, ADMIN_PIN)) return 'admin';
  if (samePin(pin, STAFF_PIN)) return 'staff';
  return null;
}
app.use('/api/staff-chat', (req, res, next) => {
  const pin = String(req.headers['x-chat-pin'] || (req.body && req.body.pin) || '').trim();
  if (!pin) return next();
  if (isLocked(req)) return res.status(429).json({ ok: false, error: LOCK_MSG });
  if (!getChatRole(pin)) addFail(req);
  next();
});

app.post('/api/staff-chat/login', (req, res) => {
  const role = getChatRole(String((req.body && req.body.pin) || '').trim());
  if (!role) return res.status(401).json({ ok: false, error: 'Galat PIN!' });
  res.json({ ok: true, role });
});

app.get('/api/staff-chat/list', (req, res) => {
  const role = getChatRole(String(req.headers['x-chat-pin'] || '').trim());
  if (!role) return res.status(401).json({ ok: false, error: 'Unauthorized' });
  const now = Date.now();
  staffChatStore = staffChatStore.filter(m => m.expiresAt > now);
  res.json({ ok: true, role, messages: staffChatStore.map(({ fileData, ...rest }) => rest) });
});

app.post('/api/staff-chat/send', (req, res) => {
  const role = getChatRole(String(req.headers['x-chat-pin'] || '').trim());
  if (!role) return res.status(401).json({ ok: false, error: 'Unauthorized' });
  const { sender, customerName, text, fileName, fileType, fileData, expireMins, viewOnly } = req.body || {};
  if (!text && !fileData) return res.status(400).json({ ok: false, error: 'Message ya file zaroori hai' });
  const mins = Math.min(1440, Math.max(5, parseInt(expireMins, 10) || 60));
  const msg = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    sender: String(sender || (role === 'admin' ? 'Owner' : 'Staff')).slice(0, 40),
    role,
    customerName: String(customerName || '').slice(0, 60),
    text: String(text || '').slice(0, 1000),
    fileName: fileName ? String(fileName).slice(0, 100) : null,
    fileType: fileType ? String(fileType).slice(0, 80) : null,
    fileData: fileData || null,
    hasFile: !!fileData,
    fileSizeKB: fileData ? Math.round((fileData.length * 0.75) / 1024) : 0,
    viewOnly: role === 'admin' ? !!viewOnly : false,
    createdAt: Date.now(),
    expiresAt: Date.now() + mins * 60000,
    logs: []
  };
  staffChatStore.push(msg);
  if (staffChatStore.length > 60) staffChatStore.shift();
  res.json({ ok: true, id: msg.id });
});

app.get('/api/staff-chat/file/:id', (req, res) => {
  const role = getChatRole(String(req.headers['x-chat-pin'] || '').trim());
  if (!role) return res.status(401).json({ ok: false, error: 'Unauthorized' });
  const msg = staffChatStore.find(m => m.id === req.params.id);
  if (!msg || msg.expiresAt <= Date.now()) return res.status(404).json({ ok: false, error: 'File expire ya delete ho chuki hai' });
  const viewer = String(req.headers['x-viewer-name'] || role).slice(0, 40);
  const action = req.query.action === 'print' ? 'Printed' : 'Viewed';
  const timeStr = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  msg.logs.push(`${action} by ${viewer} (${timeStr})`);
  if (msg.logs.length > 15) msg.logs.shift();
  res.json({ ok: true, fileName: msg.fileName, fileType: msg.fileType, fileData: msg.fileData, viewOnly: msg.viewOnly });
});

app.delete('/api/staff-chat/delete/:id', (req, res) => {
  const role = getChatRole(String(req.headers['x-chat-pin'] || '').trim());
  if (role !== 'admin') return res.status(403).json({ ok: false, error: 'Sirf Admin delete kar sakta hai' });
  staffChatStore = staffChatStore.filter(m => m.id !== req.params.id);
  res.json({ ok: true });
});

app.delete('/api/staff-chat/clear', (req, res) => {
  const role = getChatRole(String(req.headers['x-chat-pin'] || '').trim());
  if (role !== 'admin') return res.status(403).json({ ok: false, error: 'Sirf Admin clear kar sakta hai' });
  staffChatStore = [];
  res.json({ ok: true });
});

// Upload errors ka saaf message
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return next(err);
  if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ success: false, message: 'File 20 MB se badi hai.' });
  if (err.code === 'LIMIT_UNEXPECTED_FILE') return res.status(400).json({ success: false, message: 'Ek baar mein 5 se zyada files nahi.' });
  const status = err.status || 500;
  res.status(status).json({ success: false, message: status < 500 ? err.message : 'Server error' });
});

app.listen(PORT, () => {
  console.log(`\n================================================`);
  console.log(` Solution Center CSC Portal chal raha hai!`);
  console.log(` Storage Mode  : ${USE_SUPABASE ? 'Supabase Cloud (Permanent Free)' : 'Local Disk'}`);
  console.log(` Customer Site : http://localhost:${PORT}`);
  console.log(` Owner Admin   : http://localhost:${PORT}/admin.html`);
  console.log(`================================================\n`);
});
