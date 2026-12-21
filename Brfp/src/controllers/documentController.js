const { pipeline } = require('stream');
const storage = require('../services/storage');
const { documentForDownload, documentPages } = require('../services/proposalService');

// Sends a stored vendor file. Always as a download ("attachment"), never shown in the page:
// the file comes from outside, and nosniff (helmet) stops the browser guessing another type.
const download = async (req, res) => {
  const doc = await documentForDownload(req.params.id);
  const stream = storage.openRead(doc.storage_key);
  // Wait until the file is open, so a missing file becomes a normal error response.
  await new Promise((resolve, reject) => {
    stream.once('open', resolve);
    stream.once('error', reject);
  });

  res.attachment(doc.filename || `document-${doc.id}`);
  res.set({
    'Content-Type': doc.mime_type || 'application/octet-stream',
    'Content-Length': String(doc.size_bytes),
    'Cache-Control': 'private, no-store',
  });
  pipeline(stream, res, (err) => {
    if (err) req.log?.warn({ err, documentId: doc.id }, 'Download interrupted');
  });
};

// The text extracted from a document (P1.6), for checking what the system read.
const pages = async (req, res) => {
  res.json({ success: true, message: 'Document text', data: await documentPages(req.params.id) });
};

module.exports = { download, pages };
