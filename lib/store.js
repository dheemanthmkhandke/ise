const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_PATH = path.join(DATA_DIR, 'db.json');
const UPLOADS_DIR = path.join(__dirname, '..', 'uploads');
const FACULTY_PHOTOS_DIR = path.join(UPLOADS_DIR, 'faculty');
const CERTIFICATES_DIR = path.join(UPLOADS_DIR, 'certificates');

function ensureDirs() {
  [DATA_DIR, UPLOADS_DIR, FACULTY_PHOTOS_DIR, CERTIFICATES_DIR].forEach((dir) => {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  });
}

function getDefaultData() {
  return {
    faculty: [
      {
        id: 'fac-seed-1',
        employeeId: 'ISE-101',
        name: 'Dr. Ananya Sharma',
        designation: 'Associate Professor & HoD',
        department: 'Information Science & Engineering',
        qualification: 'Ph.D. in Machine Learning, M.Tech (CSE)',
        specialization: 'Artificial Intelligence, Cloud Computing & Data Science',
        email: 'ananya.sharma@ise.edu',
        phone: '+91 98765 43210',
        joiningDate: '2018-07-15',
        experienceYears: '11 Years',
        officeRoom: 'ISE Block - Room 302',
        bio: 'Leading research initiatives in applied machine learning, cloud-native architectures, and student innovation programs in the ISE Department.',
        photoUrl: '',
        isPrimaryPortalProfile: true,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    ],
    achievements: [],
  };
}

function readDb() {
  ensureDirs();
  if (!fs.existsSync(DB_PATH)) {
    const initial = getDefaultData();
    fs.writeFileSync(DB_PATH, JSON.stringify(initial, null, 2), 'utf8');
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.faculty)) parsed.faculty = [];
    if (!Array.isArray(parsed.achievements)) parsed.achievements = [];
    return parsed;
  } catch (err) {
    const fallback = getDefaultData();
    fs.writeFileSync(DB_PATH, JSON.stringify(fallback, null, 2), 'utf8');
    return fallback;
  }
}

function writeDb(data) {
  ensureDirs();
  const tempPath = `${DB_PATH}.tmp`;
  fs.writeFileSync(tempPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tempPath, DB_PATH);
}

function generateId(prefix) {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

module.exports = {
  DATA_DIR,
  UPLOADS_DIR,
  FACULTY_PHOTOS_DIR,
  CERTIFICATES_DIR,
  ensureDirs,
  readDb,
  writeDb,
  generateId,
};
