const fs = require('fs');
const path = require('path');
const { PDFParse } = require('pdf-parse');
const Tesseract = require('tesseract.js');

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.bmp', '.tif', '.tiff']);

function cleanLine(line) {
  return String(line || '')
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-:|•*]+|[\s\-:|•*]+$/g, '')
    .trim();
}

function parseCertificateText(rawText, knownFacultyNames = []) {
  const normalized = String(rawText || '')
    .replace(/\r/g, '\n')
    .replace(/--\s*\d+\s+of\s+\d+\s*--/gi, '')
    .trim();
  const lines = normalized.split('\n').map(cleanLine).filter((l) => l.length > 1);
  const flatText = lines.join(' ');
  let facultyName = '';
  const stripHonorific = (s) => s.replace(/^(dr\.?|prof\.?|mr\.?|ms\.?|mrs\.?|shri\.?|smt\.?)\s+/i, '').trim().toLowerCase();
  for (const known of knownFacultyNames) {
    const cleanKnown = stripHonorific(known);
    if (cleanKnown.length >= 3 && flatText.toLowerCase().includes(cleanKnown)) {
      facultyName = known;
      break;
    }
  }
  if (!facultyName) {
    const namePatterns = [
      /(?:this is to certify that|awarded to|presented to|conferred upon|certify that)\s+(?:the\s+)?((?:Dr\.?|Prof\.?|Mr\.?|Ms\.?|Mrs\.?)\s*[A-Z][A-Za-z.\s]{2,45}?)(?=\s+(?:has|have|from|of|for|in|who|successfully|participated|completed|attended|served|,|\n|$))/i,
      /(?:this is to certify that|awarded to|presented to|certify that)\s+([A-Z][A-Za-z.]+(?:\s+[A-Z][A-Za-z.]+){1,4})(?=\s+(?:has|have|from|of|for|in|who|successfully|participated|completed|attended|served|,|\n|$))/i,
      /(?:name\s*(?:of\s*(?:the\s*)?(?:faculty|participant|candidate))?\s*[:\-]\s*)([A-Za-z.\s]{3,50})/i,
      /\b((?:Dr\.|Prof\.)\s+[A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z.]+){0,3})/,
    ];
    for (const re of namePatterns) {
      const m = normalized.match(re);
      if (m && m[1]) {
        const candidate = cleanLine(m[1]).replace(/\s+(has|for|of|from|in)$/i, '');
        if (candidate.length >= 3 && candidate.length <= 60) {
          facultyName = candidate;
          break;
        }
      }
    }
  }

  const eventTypes = [];
  const lower = flatText.toLowerCase();
  if (/\bfdp\b|faculty development program|faculty development programme/i.test(lower)) eventTypes.push('FDP');
  if (/\bworkshop\b|hands-on training|hands on session|bootcamp/i.test(lower)) eventTypes.push('Workshop');
  if (/\bjudg(?:e|ing)\b|\bjury\b|\bevaluator\b|\bpanelist\b/i.test(lower)) eventTypes.push('Judging the event');
  if (eventTypes.length === 0 && /\bseminar\b|\bconference\b|\bsymposium\b|\bhackathon\b|\bwebinar\b|\bcourse\b|\bcertification\b|\btraining\b/i.test(lower)) eventTypes.push('Others');

  let title = '';
  const titlePatterns = [
    /(?:title(?:\s+of\s+(?:the\s+)?(?:certification|course|program|fdp|workshop|event))?\s*[:\-]\s*)([^\n]{4,120})/i,
    /(?:successfully\s+completed|participated\s+in|attended|completed\s+the\s+course\s+on|for\s+the\s+course\s+on|in\s+the)\s+(?:a\s+|an\s+|the\s+)?(?:one[- ]week|two[- ]week|5[- ]day|\d+[- ]day|\d+[- ]week)?\s*(?:online\s+|national\s+|international\s+)?(?:FDP|Faculty Development Program(?:me)?|Workshop|Course|Training|Certification|Seminar|Conference|Hackathon)?\s*(?:on|titled|entitled|:)?\s*[“"']?([A-Za-z0-9][^"\n”']{4,110}?)[”"']?(?=\s+(?:organized|conducted|held|from|during|at|on\s+\d|,|\n|$))/i,
    /[“"]([^”"\n]{6,110})[”"]/,
  ];
  for (const re of titlePatterns) {
    const m = normalized.match(re);
    if (m && m[1]) {
      const candidate = cleanLine(m[1]);
      if (candidate.length >= 4 && !/^(certificate|completion|participation|appreciation)$/i.test(candidate)) {
        title = candidate;
        break;
      }
    }
  }
  if (!title) {
    const skipRe = /^(certificate|of\s+(completion|participation|appreciation|achievement)|this\s+is\s+to\s+certify|department\s+of|date|signature|principal|hod|director|dean)/i;
    const candidateLine = lines.find((l) => l.length >= 8 && l.length <= 100 && !skipRe.test(l) && (!facultyName || !l.toLowerCase().includes(facultyName.toLowerCase())));
    if (candidateLine) title = candidateLine;
  }

  let duration = '';
  const durationPatterns = [
    /(?:duration\s*[:\-]\s*)([^\n,;]{3,60})/i,
    /(\b\d+\s*(?:days?|weeks?|months?|hours?|hrs?)\b(?:\s*\([^)]+\))?)/i,
    /((?:one|two|three|four|five|six|seven|ten)\s*[- ]?(?:day|week|month|hour)s?\b)/i,
    /(?:from\s+)?(\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}(?:\s+\d{4})?\s+(?:to|-|–|through)\s+\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9}\s*,?\s*\d{4})/i,
    /([A-Za-z]{3,9}\s+\d{1,2}\s*(?:-|–|to)\s*(?:[A-Za-z]{3,9}\s+)?\d{1,2},?\s*\d{4})/i,
    /(\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\s+(?:to|-|–)\s+\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4})/i,
  ];
  for (const re of durationPatterns) {
    const m = normalized.match(re);
    if (m && m[1]) { duration = cleanLine(m[1]); break; }
  }

  let location = '';
  const locationPatterns = [
    /(?:location|venue|place|held\s+at|conducted\s+at|organized\s+(?:by|at))\s*[:\-]?\s*([A-Z][A-Za-z0-9.,&\s\-]{3,80}?)(?=\s*(?:\n|from|during|on\s+\d|$))/i,
    /\b(Online\s*(?:Mode|Platform)?|Virtual\s*(?:Mode)?)\b/i,
    /(?:at|in)\s+([A-Z][A-Za-z.\s]+,\s*[A-Z][A-Za-z.\s]{2,35})/,
  ];
  for (const re of locationPatterns) {
    const m = normalized.match(re);
    if (m && m[1]) { location = cleanLine(m[1]); break; }
  }

  let eventName = '';
  const eventMatch = normalized.match(/(?:event(?:\s+name)?\s*[:\-]\s*|organized\s+as\s+part\s+of\s+)([^\n]{4,90})/i);
  if (eventMatch && eventMatch[1]) eventName = cleanLine(eventMatch[1]);
  else if (title) eventName = title;

  const extractedFieldsCount = [title, facultyName, duration, location].filter(Boolean).length;
  return { title, facultyName, duration, location, eventTypes, eventName, extractedFieldsCount, rawTextPreview: normalized.slice(0, 600) };
}

async function extractCertificateDetails(filePath, originalName, knownFacultyNames = []) {
  const ext = path.extname(originalName || filePath).toLowerCase();
  let rawText = '';
  let method = 'none';
  let warning = '';
  try {
    if (ext === '.pdf') {
      method = 'pdf-text';
      const buffer = fs.readFileSync(filePath);
      const parser = new PDFParse({ data: buffer });
      try {
        const result = await parser.getText();
        rawText = (result && result.text) || '';
      } finally {
        await parser.destroy();
      }
      if (!rawText.trim()) warning = 'This PDF appears to be a scanned image without embedded text. Please enter the achievement details manually below.';
    } else if (IMAGE_EXTS.has(ext)) {
      method = 'image-ocr';
      const ocrResult = await Tesseract.recognize(filePath, 'eng');
      rawText = (ocrResult && ocrResult.data && ocrResult.data.text) || '';
      if (!rawText.trim()) warning = 'OCR could not detect readable text on this image. Please fill in the fields manually.';
    } else {
      warning = `Unsupported file format (${ext || 'unknown'}) for automatic extraction. Please enter details manually.`;
    }
  } catch (err) {
    warning = `Automatic extraction encountered an issue (${err.message}). Please enter details manually below.`;
  }

  const parsed = parseCertificateText(rawText, knownFacultyNames);
  if (!warning && parsed.extractedFieldsCount === 0) warning = 'Could not automatically identify certificate fields. Please enter them manually below.';
  else if (!warning && parsed.extractedFieldsCount < 4) warning = 'Some details were auto-fetched. Please review and complete any missing fields manually.';
  return { method, autoExtracted: parsed.extractedFieldsCount > 0, warning, ...parsed };
}

module.exports = { extractCertificateDetails, parseCertificateText };
