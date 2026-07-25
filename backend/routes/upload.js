const express = require('express');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const { v4: uuidv4 } = require('uuid');
const router = express.Router();

// ─── Lenient PDF Parser ────────────────────────────────────────────────────────
// pdf-parse can throw "bad XRef entry" on non-standard PDFs (linearized,
// PDF 1.5+ cross-reference streams, etc.). We try twice:
//   1. Normal parse
//   2. With { max: 0 } to skip strict page-count validation
async function parsePdf(buffer) {
  try {
    return await pdfParse(buffer);
  } catch (firstErr) {
    // If it's a known XRef / structural issue, retry with looser options
    const msg = firstErr.message || '';
    if (
      msg.includes('bad XRef entry') ||
      msg.includes('XRef') ||
      msg.includes('Bad XRef') ||
      msg.includes('Invalid XRef') ||
      msg.includes('startxref') ||
      msg.includes('FormatError') ||
      msg.includes('UnexpectedTokenError')
    ) {
      try {
        // { max: 0 } tells pdf-parse to read all pages without strict validation
        return await pdfParse(buffer, { max: 0 });
      } catch (secondErr) {
        // Re-throw with a clearer message
        const err = new Error(
          'PDF could not be parsed. It may be encrypted, corrupted, or in an unsupported format.'
        );
        err.code = 'PDF_PARSE_FAILED';
        err.originalError = secondErr.message;
        throw err;
      }
    }
    throw firstErr;
  }
}

// ─── In-Memory Document Store ─────────────────────────────────────────────────
// Maps sessionId -> { text, filename, pageCount, wordCount, uploadedAt }
const documentStore = new Map();

// Clean up old sessions after 2 hours
setInterval(() => {
  const TWO_HOURS = 2 * 60 * 60 * 1000;
  const now = Date.now();
  for (const [id, doc] of documentStore.entries()) {
    if (now - doc.uploadedAt > TWO_HOURS) {
      documentStore.delete(id);
    }
  }
}, 30 * 60 * 1000);

// ─── Multer Config (memory storage, PDF only) ─────────────────────────────────
const storage = multer.memoryStorage();
const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'application/pdf') {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are supported'), false);
    }
  },
});

// ─── POST /api/upload ─────────────────────────────────────────────────────────
router.post('/', upload.single('pdf'), async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No PDF file provided' });
    }

    // Parse PDF
    const data = await parsePdf(req.file.buffer);

    if (!data.text || data.text.trim().length < 10) {
      return res.status(422).json({
        error: 'Could not extract text from this PDF. It may be scanned or image-based.',
      });
    }

    // Trim to ~300k chars to avoid huge payloads (well within gpt-4o-mini context)
    const MAX_CHARS = 300_000;
    const trimmed = data.text.length > MAX_CHARS
      ? data.text.slice(0, MAX_CHARS) + '\n\n[Document truncated due to length]'
      : data.text;

    const sessionId = uuidv4();
    const wordCount = trimmed.split(/\s+/).filter(Boolean).length;

    documentStore.set(sessionId, {
      text: trimmed,
      filename: req.file.originalname,
      pageCount: data.numpages,
      wordCount,
      uploadedAt: Date.now(),
    });

    res.json({
      sessionId,
      filename: req.file.originalname,
      pageCount: data.numpages,
      wordCount,
      charCount: trimmed.length,
      truncated: data.text.length > MAX_CHARS,
      message: 'PDF uploaded and parsed successfully',
    });
  } catch (err) {
    // Return a friendly error for PDF parse failures instead of a raw 500
    if (err.code === 'PDF_PARSE_FAILED') {
      return res.status(422).json({
        error: err.message,
        detail: err.originalError,
      });
    }
    next(err);
  }
});

// ─── GET /api/upload/:sessionId ───────────────────────────────────────────────
router.get('/:sessionId', (req, res) => {
  const doc = documentStore.get(req.params.sessionId);
  if (!doc) return res.status(404).json({ error: 'Session not found or expired' });
  res.json({
    filename: doc.filename,
    pageCount: doc.pageCount,
    wordCount: doc.wordCount,
    charCount: doc.text.length,
  });
});

// Export store for use in chat route
module.exports = router;
module.exports.documentStore = documentStore;
