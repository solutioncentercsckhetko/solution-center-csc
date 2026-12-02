const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PIN = process.env.ADMIN_PIN || '4567'; // Owner / Admin PIN
const STAFF_PIN = process.env.STAFF_PIN || '2180'; // Staff ka PIN

// Agar Render Persistent Disk lagayein toh DATA_ROOT env variable set kar sakte hain
const BASE_STORAGE_DIR = process.env.DATA_ROOT || __dirname;
const UPLOAD_DIR = path.join(BASE_STORAGE_DIR, 'uploads');
const DATA_DIR = path.join(BASE_STORAGE_DIR, 'data');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');
const CUSTOMERS_FILE = path.join(DATA_DIR, 'customers.json');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(ORDERS_FILE)) fs.writeFileSync(ORDERS_FILE, '[]', 'utf8');
if (!fs.existsSync(CUSTOMERS_FILE)) fs.writeFileSync(CUSTOMERS_FILE, '[]', 'utf8');

app.use(express.json({ limit: '15mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// File upload setup (Max 20MB per file, up to 5 files)
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const safeExt = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '');
    const uniqueName = `${Date.now()}-${Math.round(Math.random() * 1e6)}${safeExt}`;
    cb(null, uniqueName);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }
});

function readJSON(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return [];
  }
}

function writeJSON(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

const readOrders = () => readJSON(ORDERS_FILE);
const writeOrders = (orders) => writeJSON(ORDERS_FILE, orders);
const readCustomers = () => readJSON(CUSTOMERS_FILE);
const writeCustomers = (customers) => writeJSON(CUSTOMERS_FILE, customers);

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

function requireAdmin(req, res, next) {
  const pin = req.headers['x-admin-pin'] || req.query.pin;
  if (pin !== ADMIN_PIN) {
    return res.status(401).json({ success: false, message: 'Galat Admin PIN!' });
  }
  next();
}

// ======================================================
// CUSTOMER SIGNUP & LOGIN (OPTIONAL)
// ======================================================
app.post('/api/customer/signup', (req, res) => {
  const name = String((req.body && req.body.name) || '').trim();
  const email = String((req.body && req.body.email) || '').trim().toLowerCase();
  const phone = String((req.body && req.body.phone) || '').trim();
  const password = String((req.body && req.body.password) || '').trim();

  if (!name || (!email && !phone) || password.length < 4) {
    return res.status(400).json({ success: false, message: 'Naam, Email/Mobile aur kam se kam 4 digit password daalein.' });
  }

  const customers = readCustomers();
  const exists = customers.some(c => (email && c.email === email) || (phone && c.phone === phone));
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

  customers.push(newCustomer);
  writeCustomers(customers);

  res.json({
    success: true,
    customer: { id: newCustomer.id, name: newCustomer.name, email: newCustomer.email, phone: newCustomer.phone }
  });
});

app.post('/api/customer/login', (req, res) => {
  const identifier = String((req.body && req.body.identifier) || '').trim().toLowerCase();
  const password = String((req.body && req.body.password) || '').trim();

  if (!identifier || !password) {
    return res.status(400).json({ success: false, message: 'Email/Mobile aur Password daalein.' });
  }

  const customers = readCustomers();
  const user = customers.find(c =>
    (c.email && c.email.toLowerCase() === identifier) || (c.phone && c.phone === identifier)
  );

  if (!user || !verifyPassword(password, user.passwordHash)) {
    return res.status(401).json({ success: false, message: 'Galat Email/Mobile ya Password!' });
  }

  res.json({
    success: true,
    customer: { id: user.id, name: user.name, email: user.email, phone: user.phone }
  });
});

// ======================================================
// 1. Customer: Submit Print Order or CSC Service Request
// ======================================================
app.post('/api/orders', upload.array('files', 5), (req, res) => {
  try {
    const orders = readOrders();
    const maxNum = orders.reduce((max, o) => {
      const n = parseInt((o.tokenId || '').replace('SC-', ''), 10);
      return !isNaN(n) && n > max ? n : max;
    }, 1000);

    const tokenId = `SC-${maxNum + 1}`;
    const uploadedFiles = (req.files || []).map(f => ({
      storedName: f.filename,
      originalName: f.originalname,
      mimetype: f.mimetype,
      size: f.size
    }));

    const newOrder = {
      id: Date.now().toString(),
      tokenId,
      orderType: req.body.orderType === 'service' ? 'service' : 'print',
      customerName: (req.body.customerName || '').trim(),
      phone: (req.body.phone || '').trim(),
      customerEmail: (req.body.customerEmail || '').trim().toLowerCase(),
      serviceName: (req.body.serviceName || 'Document Print').trim(),
      printColor: req.body.printColor || '',
      paperSize: req.body.paperSize || '',
      printSides: req.body.printSides || '',
      copies: req.body.copies || '1',
      pages: req.body.pages || '1',
      deliveryMode: req.body.deliveryMode || 'Shop Pickup',
      notes: (req.body.notes || '').trim(),
      estimatedAmount: Number(req.body.estimatedAmount) || 0,
      utr: (req.body.utr || '').trim(),
      files: uploadedFiles,
      completedFiles: [],
      status: 'Pending',
      createdAt: new Date().toISOString()
    };

    if (!newOrder.customerName || !newOrder.phone) {
      return res.status(400).json({ success: false, message: 'Naam aur Mobile Number zaroori hai.' });
    }

    orders.unshift(newOrder);
    writeOrders(orders);

    res.json({
      success: true,
      order: {
        tokenId: newOrder.tokenId,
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

// ======================================================
// 2. Customer: Track Order Status by Token ID, Phone, or Email
// ======================================================
app.get('/api/orders/track', (req, res) => {
  const rawQuery = (req.query.query || '').trim();
  if (!rawQuery) {
    return res.status(400).json({ success: false, message: 'Token ID, Mobile Number ya Email daalein.' });
  }
  const qUpper = rawQuery.toUpperCase();
  const qLower = rawQuery.toLowerCase();

  const orders = readOrders();
  const matched = orders
    .filter(o =>
      (o.tokenId && o.tokenId.toUpperCase() === qUpper) ||
      (o.phone && o.phone === rawQuery) ||
      (o.customerEmail && o.customerEmail.toLowerCase() === qLower)
    )
    .slice(0, 50)
    .map(o => ({
      tokenId: o.tokenId,
      customerName: o.customerName,
      orderType: o.orderType,
      serviceName: o.serviceName,
      estimatedAmount: o.estimatedAmount,
      status: o.status,
      deliveryMode: o.deliveryMode,
      createdAt: o.createdAt,
      completedFiles: (o.completedFiles || []).map(cf => ({
        storedName: cf.storedName,
        originalName: cf.originalName,
        url: `/api/orders/completed-file/${encodeURIComponent(cf.storedName)}?token=${encodeURIComponent(o.tokenId)}`
      }))
    }));

  res.json({ success: true, orders: matched });
});

// Customer: Download Completed PDF (Verified by Token ID)
app.get('/api/orders/completed-file/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const token = String(req.query.token || '').trim().toUpperCase();
  if (!token) return res.status(400).send('Token Number zaroori hai.');

  const orders = readOrders();
  const order = orders.find(o => (o.tokenId || '').toUpperCase() === token);
  if (!order) return res.status(404).send('Order nahi mila.');

  const fileMeta = (order.completedFiles || []).find(f => f.storedName === safeName);
  if (!fileMeta) return res.status(403).send('File access allowed nahi hai.');

  const filePath = path.join(UPLOAD_DIR, safeName);
  if (!fs.existsSync(filePath)) return res.status(404).send('File server par nahi mili.');

  if (req.query.view === '1') {
    return res.sendFile(filePath);
  }
  res.download(filePath, fileMeta.originalName || safeName);
});

// ======================================================
// 3-6. ADMIN ROUTES
// ======================================================
app.get('/api/admin/orders', requireAdmin, (req, res) => {
  const orders = readOrders();
  res.json({ success: true, orders });
});

app.patch('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const orders = readOrders();
  const idx = orders.findIndex(o => o.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'Order nahi mila.' });
  if (req.body.status) orders[idx].status = req.body.status;
  if (req.body.estimatedAmount !== undefined) {
    orders[idx].estimatedAmount = Number(req.body.estimatedAmount) || 0;
  }
  writeOrders(orders);
  res.json({ success: true, order: orders[idx] });
});

// Admin: Upload Completed PDF / File for Customer
app.post('/api/admin/orders/:id/completed', requireAdmin, upload.array('files', 5), (req, res) => {
  const orders = readOrders();
  const idx = orders.findIndex(o => o.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'Order nahi mila.' });

  const newFiles = (req.files || []).map(f => ({
    storedName: f.filename,
    originalName: f.originalname,
    mimetype: f.mimetype,
    size: f.size,
    uploadedAt: new Date().toISOString()
  }));

  if (!newFiles.length) {
    return res.status(400).json({ success: false, message: 'Kam se kam ek PDF/File chunein.' });
  }

  orders[idx].completedFiles = [...(orders[idx].completedFiles || []), ...newFiles];
  orders[idx].status = 'Completed';
  writeOrders(orders);

  res.json({ success: true, order: orders[idx] });
});

// Admin: Delete a specific Completed File
app.delete('/api/admin/orders/:id/completed/:filename', requireAdmin, (req, res) => {
  const orders = readOrders();
  const idx = orders.findIndex(o => o.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'Order nahi mila.' });

  const safeName = path.basename(req.params.filename);
  orders[idx].completedFiles = (orders[idx].completedFiles || []).filter(f => f.storedName !== safeName);
  const filePath = path.join(UPLOAD_DIR, safeName);
  if (fs.existsSync(filePath)) fs.unlinkSync(filePath);

  writeOrders(orders);
  res.json({ success: true, order: orders[idx] });
});

app.delete('/api/admin/orders/:id', requireAdmin, (req, res) => {
  const orders = readOrders();
  const idx = orders.findIndex(o => o.id === req.params.id);
  if (idx === -1) return res.status(404).json({ success: false, message: 'Order nahi mila.' });
  const [removed] = orders.splice(idx, 1);
  [...(removed.files || []), ...(removed.completedFiles || [])].forEach(f => {
    const filePath = path.join(UPLOAD_DIR, path.basename(f.storedName));
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  });
  writeOrders(orders);
  res.json({ success: true });
});

app.get('/api/admin/files/:filename', requireAdmin, (req, res) => {
  const safeName = path.basename(req.params.filename);
  const filePath = path.join(UPLOAD_DIR, safeName);
  if (!fs.existsSync(filePath)) return res.status(404).send('File not found');
  if (req.query.download === '1') {
    return res.download(filePath, req.query.name || safeName);
  }
  res.sendFile(filePath);
});

// ======================================================
// 7. SAFE STAFF CHAT BOX API (Documents Safe Sharing)
// ======================================================
let staffChatStore = [];

setInterval(() => {
  const now = Date.now();
  staffChatStore = staffChatStore.filter(m => m.expiresAt > now);
}, 60000);

function getChatRole(pin) {
  if (pin === ADMIN_PIN) return 'admin';
  if (pin === STAFF_PIN) return 'staff';
  return null;
}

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
  const metaList = staffChatStore.map(({ fileData, ...rest }) => rest);
  res.json({ ok: true, role, messages: metaList });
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
  if (!msg || msg.expiresAt <= Date.now()) {
    return res.status(404).json({ ok: false, error: 'File expire ya delete ho chuki hai' });
  }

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

app.listen(PORT, () => {
  console.log(`\n================================================`);
  console.log(` Solution Center CSC Portal chal raha hai!`);
  console.log(` Customer Site : http://localhost:${PORT}`);
  console.log(` Owner Admin   : http://localhost:${PORT}/admin.html`);
  console.log(` Staff Chat    : http://localhost:${PORT}/staff-chat.html`);
  console.log(`================================================\n`);
});
