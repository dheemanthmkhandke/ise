# ISE Department Portal

A faculty portal for Information Science & Engineering department management.

## Features

- Faculty profile management
- Certificate upload and achievement tracking with OCR extraction
- Admin dashboard with role-based access
- PDF report generation and ZIP export

## Tech Stack

- Node.js and Express
- Tesseract.js for certificate text extraction
- PDFKit for report generation
- Multer for file uploads

## Setup

```bash
npm install
npm start
```

The server listens on port `3000` by default. Set `PORT` to change it.

## Important security note

Configure strong credentials and move account passwords out of source code before deploying this application. Runtime database records and uploaded faculty/certificate files are intentionally excluded from version control by `.gitignore`.

## Tests

```bash
npm test
```
