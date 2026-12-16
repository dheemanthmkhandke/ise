const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { ZipArchive } = require('archiver');
const { CERTIFICATES_DIR } = require('./store');

function sanitizeFilename(name) {
  return String(name || 'item').replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/\s+/g, '_').slice(0, 60);
}

function formatDate(iso) {
  if (!iso) return 'N/A';
  try {
    return new Date(iso).toLocaleString('en-IN', { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  } catch { return iso; }
}

function generateAchievementsPdf(res, achievements, facultyList, filters = {}) {
  const doc = new PDFDocument({
    size: 'A4', margin: 42, bufferPages: true,
    info: { Title: 'ISE Department - Faculty Achievements Detailed Report', Author: 'Department of Information Science & Engineering' },
  });
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="ISE_Faculty_Achievements_Report_${new Date().toISOString().slice(0, 10)}.pdf"`);
  doc.pipe(res);

  const NAVY = '#134E4A'; const GOLD = '#C48F31'; const SLATE = '#4B5563'; const LIGHT_BG = '#F7F5F0'; const BORDER = '#DDD6C7';
  doc.rect(0, 0, doc.page.width, 96).fill(NAVY); doc.rect(0, 96, doc.page.width, 4).fill(GOLD);
  doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(18).text('DEPARTMENT OF INFORMATION SCIENCE & ENGINEERING', 42, 24);
  doc.fillColor('#E2E8F0').font('Helvetica').fontSize(11).text('Faculty Achievements & Certifications — Detailed Report', 42, 50);
  doc.fillColor('#FDE68A').fontSize(9.5).text(`Generated on: ${formatDate(new Date().toISOString())}`, 42, 70);
  doc.y = 118;

  const activeFilters = [];
  if (filters.startDate || filters.endDate) activeFilters.push(`Report Period: ${filters.startDate || 'Beginning'} to ${filters.endDate || 'Present'}`);
  else activeFilters.push('Report Period: All Time');
  if (filters.faculty && filters.faculty !== 'ALL') activeFilters.push(`Faculty: ${filters.faculty}`);
  if (filters.eventType && filters.eventType !== 'ALL') activeFilters.push(`Event Type: ${filters.eventType}`);
  if (filters.search) activeFilters.push(`Search: "${filters.search}"`);
  if (activeFilters.length > 0) {
    doc.fillColor(SLATE).font('Helvetica-Oblique').fontSize(9.5).text(activeFilters.join('  |  '), 42, doc.y);
    doc.moveDown(0.6);
  }

  const counts = { total: achievements.length, fdp: 0, workshop: 0, judging: 0, others: 0 };
  achievements.forEach((a) => {
    const types = Array.isArray(a.eventTypes) ? a.eventTypes : [];
    if (types.includes('FDP')) counts.fdp += 1;
    if (types.includes('Workshop')) counts.workshop += 1;
    if (types.includes('Judging the event')) counts.judging += 1;
    if (types.includes('Others')) counts.others += 1;
  });
  const uniqueFaculty = new Set(achievements.map((a) => (a.facultyName || '').trim()).filter(Boolean)).size;
  const boxY = doc.y; const boxWidth = doc.page.width - 84;
  doc.roundedRect(42, boxY, boxWidth, 56, 6).fillAndStroke(LIGHT_BG, BORDER);
  const stats = [
    { label: 'Total Records', value: String(counts.total) }, { label: 'Faculty Covered', value: String(uniqueFaculty) },
    { label: 'FDP', value: String(counts.fdp) }, { label: 'Workshops', value: String(counts.workshop) },
    { label: 'Judging', value: String(counts.judging) }, { label: 'Others', value: String(counts.others) },
  ];
  const colW = boxWidth / stats.length;
  stats.forEach((stat, idx) => {
    const x = 42 + idx * colW;
    doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(15).text(stat.value, x, boxY + 11, { width: colW, align: 'center' });
    doc.fillColor(SLATE).font('Helvetica').fontSize(8.5).text(stat.label, x, boxY + 33, { width: colW, align: 'center' });
  });
  doc.y = boxY + 74;
  if (achievements.length === 0) {
    doc.fillColor(SLATE).font('Helvetica').fontSize(12).text('No faculty achievement records match the selected criteria.', 42, doc.y + 10);
    doc.end(); return;
  }

  achievements.forEach((item, index) => {
    const matchedFaculty = facultyList.find((f) => f.id === item.facultyId || f.name.toLowerCase() === (item.facultyName || '').toLowerCase());
    const designation = matchedFaculty ? matchedFaculty.designation : item.designation || 'Faculty';
    const eventTypesStr = Array.isArray(item.eventTypes) && item.eventTypes.length > 0 ? item.eventTypes.join(', ') : 'Not specified';
    if (doc.y > doc.page.height - 205) { doc.addPage(); doc.y = 42; }
    const startY = doc.y; const cardW = doc.page.width - 84;
    doc.roundedRect(42, startY, cardW, 24, 4).fill(NAVY);
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(10.5).text(`#${index + 1}  ${item.title || 'Untitled Certification'}`, 52, startY + 6, { width: cardW - 20, ellipsis: true });
    let curY = startY + 32;
    const rows = [
      ['Name of the Faculty', `${item.facultyName || 'N/A'} (${designation})`], ['Title of Certification', item.title || 'N/A'],
      ['Event Category', eventTypesStr], ['Event Name / Details', item.eventName || 'N/A'],
      ['Duration of the Course', item.duration || 'N/A'], ['Location / Venue', item.location || 'N/A'],
      ['Certificate File', item.originalFilename || 'Manual Entry (No file attached)'],
      ['Entry Mode & Date', `${item.autoExtracted ? 'Auto-Extracted + Verified' : 'Manual Entry'}  |  ${formatDate(item.createdAt)}`],
    ];
    rows.forEach(([label, val]) => {
      doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(9).text(`${label}:`, 52, curY, { width: 145 });
      const valHeight = doc.heightOfString(String(val), { width: cardW - 170 });
      doc.fillColor('#1E293B').font('Helvetica').fontSize(9).text(String(val), 202, curY, { width: cardW - 170 });
      curY += Math.max(15, valHeight + 4);
    });
    if (item.storedFilename) {
      const certPath = path.resolve(CERTIFICATES_DIR, path.basename(item.storedFilename));
      const ext = path.extname(certPath).toLowerCase();
      if (certPath.startsWith(path.resolve(CERTIFICATES_DIR)) && fs.existsSync(certPath) && ['.png', '.jpg', '.jpeg'].includes(ext)) {
        try {
          if (curY > doc.page.height - 150) { doc.addPage(); curY = 42; }
          doc.fillColor(SLATE).font('Helvetica-Oblique').fontSize(8).text('Certificate Preview:', 52, curY + 2);
          curY += 14; doc.image(certPath, 52, curY, { fit: [220, 110] }); curY += 116;
        } catch { /* Ignore unreadable image preview */ }
      }
    }
    doc.moveTo(42, curY + 4).lineTo(42 + cardW, curY + 4).lineWidth(0.75).strokeColor(BORDER).stroke();
    doc.y = curY + 14;
  });
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    doc.fillColor(SLATE).font('Helvetica').fontSize(8).text(`ISE Department Achievement Portal  |  Page ${i + 1} of ${range.count}`, 42, doc.page.height - 28, { width: doc.page.width - 84, align: 'center' });
  }
  doc.end();
}

function streamCertificatesZip(res, achievements, filters = {}) {
  const archive = new ZipArchive({ zlib: { level: 9 } });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="ISE_Faculty_Certificates_${new Date().toISOString().slice(0, 10)}.zip"`);
  archive.on('error', (err) => {
    if (!res.headersSent) res.status(500).json({ error: `Failed to generate ZIP: ${err.message}` });
    else res.end();
  });
  archive.pipe(res);
  const periodStr = filters.startDate || filters.endDate ? `${filters.startDate || 'Beginning'} to ${filters.endDate || 'Present'}` : 'All Time';
  const summaryLines = [
    'ISE DEPARTMENT — FACULTY ACHIEVEMENTS & CERTIFICATES ARCHIVE', `Generated: ${new Date().toISOString()}`,
    `Report Period: ${periodStr}`, `Total Records: ${achievements.length}`, '='.repeat(72), '',
  ];
  const csvRows = [['No', 'Faculty Name', 'Title of Certification', 'Event Types', 'Event Name', 'Duration', 'Location', 'Certificate File', 'Submitted At'].map((h) => `"${h}"`).join(',')];
  let attachedCount = 0;
  achievements.forEach((item, idx) => {
    const num = String(idx + 1).padStart(2, '0');
    const facFolder = sanitizeFilename(item.facultyName || 'Unknown_Faculty');
    const safeTitle = sanitizeFilename(item.title || 'Certificate');
    const eventTypes = Array.isArray(item.eventTypes) ? item.eventTypes.join('; ') : '';
    let zipFileEntry = 'No file attached';
    if (item.storedFilename) {
      const fullPath = path.resolve(CERTIFICATES_DIR, path.basename(item.storedFilename));
      if (fullPath.startsWith(path.resolve(CERTIFICATES_DIR)) && fs.existsSync(fullPath)) {
        const ext = path.extname(fullPath) || path.extname(item.originalFilename || '') || '.bin';
        const archivePath = `certificates/${facFolder}/${num}_${safeTitle}${ext}`;
        archive.file(fullPath, { name: archivePath }); zipFileEntry = archivePath; attachedCount += 1;
      }
    }
    summaryLines.push(
      `#${num} ${item.title || 'Untitled'}`, `   Faculty   : ${item.facultyName || 'N/A'}`,
      `   Types     : ${eventTypes || 'N/A'}`, `   Event     : ${item.eventName || 'N/A'}`,
      `   Duration  : ${item.duration || 'N/A'}`, `   Location  : ${item.location || 'N/A'}`,
      `   File Path : ${zipFileEntry}`, `   Submitted : ${item.createdAt || 'N/A'}`, ''
    );
    const escapeCsv = (v) => `"${String(v || '').replace(/"/g, '""')}"`;
    csvRows.push([num, item.facultyName, item.title, eventTypes, item.eventName, item.duration, item.location, zipFileEntry, item.createdAt].map(escapeCsv).join(','));
  });
  summaryLines.push(`Total Certificate Files Bundled: ${attachedCount}`);
  archive.append(summaryLines.join('\n'), { name: 'README_Summary.txt' });
  archive.append(csvRows.join('\n'), { name: 'Achievements_Index.csv' });
  archive.finalize();
}

module.exports = { generateAchievementsPdf, streamCertificatesZip };
