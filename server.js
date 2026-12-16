const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const {
  FACULTY_PHOTOS_DIR,
  CERTIFICATES_DIR,
  ensureDirs,
  readDb,
  writeDb,
  generateId,
} = require('./lib/store');
const { extractCertificateDetails } = require('./lib/extractor');
const { generateAchievementsPdf, streamCertificatesZip } = require('./lib/report');

const app = express();
const PORT = process.env.PORT || 3000;

ensureDirs();

// Hardcoded login credentials (only two accounts as requested: Admin & Faculty)
const USERS = {
  admin: {
    username: 'admin',
    password: 'admin123',
    role: 'admin',
    displayName: 'ISE Department Admin',
  },
  faculty: {
    username: 'faculty',
    password: 'faculty123',
    role: 'faculty',
    displayName: 'ISE Faculty Member',
  },
};

// In-memory active session tokens
const sessions = new Map();

function createSession(user) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, {
    username: user.username,
    role: user.role,
    displayName: user.displayName,
    facultyId: user.facultyId || '',
    createdAt: Date.now(),
  });
  return token;
}

function getAuthSession(req) {
  const authHeader = req.headers.authorization || '';
  let token = '';
  if (authHeader.startsWith('Bearer ')) {
    token = authHeader.slice(7).trim();
  } else if (req.query && req.query.token) {
    token = String(req.query.token).trim();
  }
  if (!token) return null;
  return sessions.get(token) || null;
}

function requireAuth(req, res, next) {
  const session = getAuthSession(req);
  if (!session) {
    return res.status(401).json({ error: 'Authentication required. Please log in.' });
  }
  req.user = session;
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    return res.status(403).json({
      error: 'Access denied. Only the Department Admin can create, edit, or delete faculty records.',
    });
  }
  next();
}

// Multer storage configurations
const photoStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, FACULTY_PHOTOS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.png';
    cb(null, `fac_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`);
  },
});

const certStorage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, CERTIFICATES_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase() || '.pdf';
    cb(null, `cert_${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`);
  },
});

const uploadPhoto = multer({
  storage: photoStorage,
  limits: { fileSize: 8 * 1024 * 1024 },
});

const uploadCert = multer({
  storage: certStorage,
  limits: { fileSize: 20 * 1024 * 1024 },
});

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

// Serve static frontend files
app.use(express.static(path.join(__dirname, 'public')));

// Serve uploaded photos & certificates
app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

// Serve the department poster image directly from workspace root
app.get('/assets/poster.png', (req, res) => {
  const posterPath = path.join(__dirname, 'ISE Department Technology Poster.png');
  if (fs.existsSync(posterPath)) {
    return res.sendFile(posterPath);
  }
  return res.status(404).send('Poster image not found');
});

// ================= AUTH ROUTES =================
app.post('/api/login', (req, res) => {
  const username = String((req.body && req.body.username) || '').trim().toLowerCase();
  const password = String((req.body && req.body.password) || '');

  let authUser = USERS[username];
  if (authUser) {
    if (authUser.password !== password) {
      return res.status(401).json({
        error: 'Invalid credentials. Please check your username/email and password.',
      });
    }
  } else {
    const db = readDb();
    const matchedFaculty = db.faculty.find(
      (f) =>
        f.email &&
        f.email.trim().toLowerCase() === username &&
        f.password &&
        f.password === password
    );
    if (!matchedFaculty) {
      return res.status(401).json({
        error: 'Invalid credentials. Please check your username/email and password.',
      });
    }
    authUser = {
      username: matchedFaculty.email.trim().toLowerCase(),
      role: 'faculty',
      displayName: matchedFaculty.name,
      facultyId: matchedFaculty.id,
    };
  }

  const token = createSession(authUser);
  res.json({
    token,
    user: {
      username: authUser.username,
      role: authUser.role,
      displayName: authUser.displayName,
      facultyId: authUser.facultyId || '',
    },
  });
});

app.post('/api/logout', (req, res) => {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    sessions.delete(authHeader.slice(7).trim());
  }
  res.json({ ok: true });
});

app.get('/api/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

function sanitizeFacultyForClient(fac) {
  const { password, ...rest } = fac;
  return {
    ...rest,
    hasPassword: Boolean(password),
  };
}

// ================= FACULTY ROUTES =================
// Read faculty profiles (both Admin & Faculty can view; Faculty cannot modify)
app.get('/api/faculty', requireAuth, (req, res) => {
  const db = readDb();
  res.json({ faculty: db.faculty.map(sanitizeFacultyForClient) });
});

// Create faculty (Admin ONLY)
app.post('/api/faculty', requireAuth, requireAdmin, uploadPhoto.single('photo'), (req, res) => {
  const db = readDb();
  const body = req.body || {};
  const name = String(body.name || '').trim();
  const designation = String(body.designation || '').trim();
  const email = String(body.email || '').trim();
  const password = String(body.password || '');

  if (!name || !designation) {
    return res.status(400).json({ error: 'Faculty Name and Designation are required.' });
  }
  if (password && !email) {
    return res.status(400).json({ error: 'Email Address is required when setting a faculty login password.' });
  }
  if (email && db.faculty.some((f) => (f.email || '').trim().toLowerCase() === email.toLowerCase())) {
    return res.status(400).json({ error: 'A faculty profile with this email address already exists.' });
  }

  const isPrimary = String(body.isPrimaryPortalProfile) === 'true' || db.faculty.length === 0;
  if (isPrimary) db.faculty.forEach((f) => { f.isPrimaryPortalProfile = false; });

  const now = new Date().toISOString();
  const newFaculty = {
    id: generateId('fac'),
    employeeId: String(body.employeeId || '').trim() || `ISE-${100 + db.faculty.length + 1}`,
    name,
    designation,
    department: String(body.department || '').trim() || 'Information Science & Engineering',
    qualification: String(body.qualification || '').trim(),
    specialization: String(body.specialization || '').trim(),
    email,
    password,
    phone: String(body.phone || '').trim(),
    joiningDate: String(body.joiningDate || '').trim(),
    experienceYears: String(body.experienceYears || '').trim(),
    officeRoom: String(body.officeRoom || '').trim(),
    bio: String(body.bio || '').trim(),
    photoUrl: req.file ? `/uploads/faculty/${req.file.filename}` : '',
    isPrimaryPortalProfile: isPrimary,
    createdAt: now,
    updatedAt: now,
  };
  db.faculty.push(newFaculty);
  writeDb(db);
  res.status(201).json({ faculty: sanitizeFacultyForClient(newFaculty) });
});

// Update faculty (Admin ONLY)
app.put('/api/faculty/:id', requireAuth, requireAdmin, uploadPhoto.single('photo'), (req, res) => {
  const db = readDb();
  const idx = db.faculty.findIndex((f) => f.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Faculty record not found.' });

  const body = req.body || {};
  const current = db.faculty[idx];
  const name = String(body.name || current.name).trim();
  const designation = String(body.designation || current.designation).trim();
  const email = body.email !== undefined ? String(body.email).trim() : current.email;
  const nextPassword = body.password !== undefined && String(body.password) !== '' ? String(body.password) : current.password || '';

  if (!name || !designation) return res.status(400).json({ error: 'Faculty Name and Designation are required.' });
  if (nextPassword && !email) return res.status(400).json({ error: 'Email Address is required when setting a faculty login password.' });
  if (email && db.faculty.some((f) => f.id !== current.id && (f.email || '').trim().toLowerCase() === email.toLowerCase())) {
    return res.status(400).json({ error: 'Another faculty profile already uses this email address.' });
  }

  const isPrimary = body.isPrimaryPortalProfile !== undefined ? String(body.isPrimaryPortalProfile) === 'true' : current.isPrimaryPortalProfile;
  if (isPrimary) db.faculty.forEach((f) => { f.isPrimaryPortalProfile = false; });

  // Delete old photo file if replaced
  let photoUrl = current.photoUrl;
  if (req.file) {
    if (current.photoUrl && current.photoUrl.startsWith('/uploads/faculty/')) {
      const oldPath = path.join(__dirname, current.photoUrl);
      if (fs.existsSync(oldPath)) {
        try { fs.unlinkSync(oldPath); } catch { /* ignore cleanup failure */ }
      }
    }
    photoUrl = `/uploads/faculty/${req.file.filename}`;
  }

  db.faculty[idx] = {
    ...current,
    employeeId: body.employeeId !== undefined ? String(body.employeeId).trim() : current.employeeId,
    name,
    designation,
    department: body.department !== undefined ? String(body.department).trim() : current.department,
    qualification: body.qualification !== undefined ? String(body.qualification).trim() : current.qualification,
    specialization: body.specialization !== undefined ? String(body.specialization).trim() : current.specialization,
    email,
    password: nextPassword,
    phone: body.phone !== undefined ? String(body.phone).trim() : current.phone,
    joiningDate: body.joiningDate !== undefined ? String(body.joiningDate).trim() : current.joiningDate,
    experienceYears: body.experienceYears !== undefined ? String(body.experienceYears).trim() : current.experienceYears,
    officeRoom: body.officeRoom !== undefined ? String(body.officeRoom).trim() : current.officeRoom,
    bio: body.bio !== undefined ? String(body.bio).trim() : current.bio,
    photoUrl,
    isPrimaryPortalProfile: isPrimary,
    updatedAt: new Date().toISOString(),
  };
  writeDb(db);
  res.json({ faculty: sanitizeFacultyForClient(db.faculty[idx]) });
});

// Delete faculty (Admin ONLY)
app.delete('/api/faculty/:id', requireAuth, requireAdmin, (req, res) => {
  const db = readDb();
  const idx = db.faculty.findIndex((f) => f.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Faculty record not found.' });
  const [removed] = db.faculty.splice(idx, 1);
  if (removed.photoUrl && removed.photoUrl.startsWith('/uploads/faculty/')) {
    const oldPath = path.join(__dirname, removed.photoUrl);
    if (fs.existsSync(oldPath)) {
      try { fs.unlinkSync(oldPath); } catch { /* ignore cleanup failure */ }
    }
  }
  if (removed.isPrimaryPortalProfile && db.faculty.length > 0) db.faculty[0].isPrimaryPortalProfile = true;
  writeDb(db);
  res.json({ ok: true, removedId: removed.id });
});

// ================= CERTIFICATE EXTRACTION & ACHIEVEMENT ROUTES =================
// Upload a certificate file and auto-extract details (with stored temp/permanent file handle)
app.post('/api/achievements/extract', requireAuth, uploadCert.single('certificate'), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Please select a certificate file (PDF or image) to upload.' });
  const db = readDb();
  const knownNames = db.faculty.map((f) => f.name);
  const extracted = await extractCertificateDetails(req.file.path, req.file.originalname, knownNames);
  res.json({
    file: {
      storedFilename: req.file.filename,
      originalFilename: req.file.originalname,
      fileUrl: `/uploads/certificates/${req.file.filename}`,
      mimeType: req.file.mimetype,
      size: req.file.size,
    },
    extracted,
  });
});

// List achievements (filterable)
function filterAchievements(achievements, query = {}) {
  const facultyFilter = String(query.faculty || 'ALL').trim();
  const eventTypeFilter = String(query.eventType || 'ALL').trim();
  const search = String(query.search || '').trim().toLowerCase();
  const startDateStr = String(query.startDate || '').trim();
  const endDateStr = String(query.endDate || '').trim();
  const startTs = startDateStr ? new Date(`${startDateStr}T00:00:00.000`).getTime() : null;
  const endTs = endDateStr ? new Date(`${endDateStr}T23:59:59.999`).getTime() : null;

  return achievements.filter((item) => {
    if (facultyFilter && facultyFilter !== 'ALL') {
      const matchesFac = item.facultyId === facultyFilter || (item.facultyName || '').toLowerCase() === facultyFilter.toLowerCase();
      if (!matchesFac) return false;
    }
    if (eventTypeFilter && eventTypeFilter !== 'ALL') {
      const types = Array.isArray(item.eventTypes) ? item.eventTypes : [];
      if (!types.includes(eventTypeFilter)) return false;
    }
    if (startTs !== null && !Number.isNaN(startTs)) {
      const itemTs = new Date(item.createdAt).getTime();
      if (Number.isNaN(itemTs) || itemTs < startTs) return false;
    }
    if (endTs !== null && !Number.isNaN(endTs)) {
      const itemTs = new Date(item.createdAt).getTime();
      if (Number.isNaN(itemTs) || itemTs > endTs) return false;
    }
    if (search) {
      const haystack = [item.title, item.facultyName, item.duration, item.location, item.eventName, ...(Array.isArray(item.eventTypes) ? item.eventTypes : [])].join(' ').toLowerCase();
      if (!haystack.includes(search)) return false;
    }
    return true;
  });
}

app.get('/api/achievements', requireAuth, (req, res) => {
  const db = readDb();
  const filtered = filterAchievements(db.achievements, req.query);
  const sorted = [...filtered].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  res.json({ achievements: sorted });
});

// Submit one or multiple achievements in a single batch
app.post('/api/achievements/batch', requireAuth, (req, res) => {
  const items = req.body && Array.isArray(req.body.items) ? req.body.items : [];
  if (items.length === 0) return res.status(400).json({ error: 'Please add at least one achievement record before submitting.' });
  const db = readDb();
  const created = [];
  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i] || {};
    const title = String(raw.title || '').trim();
    const facultyName = String(raw.facultyName || '').trim();
    const duration = String(raw.duration || '').trim();
    const location = String(raw.location || '').trim();
    const eventTypes = Array.isArray(raw.eventTypes) ? raw.eventTypes.map((t) => String(t).trim()).filter(Boolean) : [];
    const eventName = String(raw.eventName || '').trim();
    if (!title || !facultyName || !duration || !location) {
      return res.status(400).json({ error: `Achievement #${i + 1}: Title of certification, Name of the faculty, Duration of the course, and Location are required.` });
    }
    if (eventTypes.length === 0) {
      return res.status(400).json({ error: `Achievement #${i + 1}: Please select at least one Event Category (FDP, Workshop, Judging the event, or Others).` });
    }
    if (eventTypes.includes('Others') && !eventName) {
      return res.status(400).json({ error: `Achievement #${i + 1}: Please enter the event details in the event space when 'Others' is selected.` });
    }
    const matchedFac = db.faculty.find((f) => (raw.facultyId && f.id === raw.facultyId) || f.name.toLowerCase() === facultyName.toLowerCase());
    const safeStoredFilename = raw.storedFilename ? path.basename(String(raw.storedFilename).trim()) : '';
    const record = {
      id: generateId('ach'),
      facultyId: matchedFac ? matchedFac.id : raw.facultyId || '',
      facultyName,
      designation: matchedFac ? matchedFac.designation : String(raw.designation || '').trim(),
      title,
      duration,
      location,
      eventTypes,
      eventName,
      storedFilename: safeStoredFilename,
      originalFilename: String(raw.originalFilename || '').trim(),
      fileUrl: safeStoredFilename ? `/uploads/certificates/${safeStoredFilename}` : '',
      autoExtracted: Boolean(raw.autoExtracted),
      submittedBy: req.user.username,
      createdAt: new Date().toISOString(),
    };
    db.achievements.push(record); created.push(record);
  }
  writeDb(db);
  res.status(201).json({ created, count: created.length });
});

// Delete achievement (Admin or owner)
app.delete('/api/achievements/:id', requireAuth, (req, res) => {
  const db = readDb();
  const idx = db.achievements.findIndex((a) => a.id === req.params.id);
  if (idx === -1) return res.status(404).json({ error: 'Achievement record not found.' });
  const target = db.achievements[idx];
  const isOwner = target.submittedBy === req.user.username || (req.user.facultyId && target.facultyId === req.user.facultyId);
  if (req.user.role !== 'admin' && !isOwner) return res.status(403).json({ error: 'You can only delete your own achievement records.' });
  const [removed] = db.achievements.splice(idx, 1);
  if (removed.storedFilename) {
    const safeName = path.basename(removed.storedFilename);
    const filePath = path.resolve(CERTIFICATES_DIR, safeName);
    if (filePath.startsWith(path.resolve(CERTIFICATES_DIR)) && fs.existsSync(filePath)) {
      try { fs.unlinkSync(filePath); } catch { /* ignore cleanup failure */ }
    }
  }
  writeDb(db);
  res.json({ ok: true, removedId: removed.id });
});

// ================= ADMIN REPORT & ZIP EXPORTS =================
app.get('/api/admin/report/pdf', requireAuth, requireAdmin, (req, res) => {
  const db = readDb();
  const filtered = filterAchievements(db.achievements, req.query).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  generateAchievementsPdf(res, filtered, db.faculty, req.query);
});

app.get('/api/admin/certificates/zip', requireAuth, requireAdmin, (req, res) => {
  const db = readDb();
  const filtered = filterAchievements(db.achievements, req.query).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  streamCertificatesZip(res, filtered, req.query);
});

// Fallback to SPA index
app.get('/{*splat}', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Express JSON error handler (Multer file size & unexpected errors)
app.use((err, req, res, next) => {
  if (err && err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Uploaded file is too large. Please keep files under the upload limit.' });
  if (err) return res.status(err.status || 500).json({ error: err.message || 'Internal server error' });
  next();
});

app.listen(PORT, () => {
  console.log(`ISE Department Portal running at http://localhost:${PORT}`);
});
