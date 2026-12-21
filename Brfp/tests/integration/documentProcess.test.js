// The text-extraction job (P1.6) against the real database, file storage, Redis queue and
// extraction thread: what it stores for each kind of document, and how it fails.
const fs = require('fs');

jest.mock('../../src/utils/logger', () => {
  const log = { debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  log.child = () => log;
  return log;
});

const { sequelize } = require('../../src/config/db');
const { Document, DocumentPage, EmailReply } = require('../../src/models/index');
const storage = require('../../src/services/storage');
const {
  processDocumentJob,
  handleFailedDocumentJob,
} = require('../../src/workers/documentProcess');
const {
  documentQueue,
  closeDocumentQueue,
  requeuePendingDocuments,
} = require('../../src/queue/documentQueue');
const logger = require('../../src/utils/logger');
const { pdfFile } = require('../support/pdfFile');
const { docxFile, xlsxFile } = require('../support/officeFiles');
const files = require('../support/sampleFiles');

const MIME = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  png: 'image/png',
};

let reply;

// A stored attachment, as ingestion records it.
async function attachment(type, content, fields = {}) {
  const { key, sha256 } = await storage.put('files', content);
  return Document.create({
    email_reply_id: reply.id,
    source: 'attachment',
    filename: `offer.${type}`,
    mime_type: MIME[type],
    size_bytes: content.length,
    sha256,
    storage_key: key,
    status: 'stored',
    text_status: 'pending',
    ...fields,
  });
}

const run = (document) =>
  processDocumentJob({ id: `document-${document.id}`, data: { document_id: document.id } });
const pagesOf = async (document) =>
  (
    await DocumentPage.findAll({
      where: { document_id: document.id },
      order: [['position', 'ASC']],
    })
  ).map((p) => ({
    position: p.position,
    locator: p.locator,
    content: p.content,
    char_count: p.char_count,
    low_text: p.low_text,
  }));

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  reply = await EmailReply.create({
    vendor_email: 'sales@acme.example',
    message_id: '<offer@acme.example>',
    subject: 'Offer',
    body: 'Please find our offer attached. Prices are valid for 60 days.',
    received_at: new Date(),
    match_status: 'matched',
    ai_status: 'pending',
  });
});

afterAll(async () => {
  await documentQueue().obliterate({ force: true });
  await closeDocumentQueue();
  await sequelize.close();
});

describe('reading each kind of document', () => {
  test('PDF: one page per PDF page; a page without text is flagged and the document is low_text', async () => {
    const doc = await attachment('pdf', pdfFile(['Unit price 900 USD per laptop, 50 units', '']));
    expect(await run(doc)).toBe('low_text');

    expect(await pagesOf(doc)).toEqual([
      {
        position: 1,
        locator: 'page 1',
        content: 'Unit price 900 USD per laptop, 50 units',
        char_count: 39,
        low_text: false,
      },
      { position: 2, locator: 'page 2', content: '', char_count: 0, low_text: true },
    ]);
    expect(await doc.reload()).toMatchObject({
      text_status: 'low_text',
      page_count: 2,
      text_error: null,
    });
  });

  test('a PDF with text on every page is ok', async () => {
    const doc = await attachment('pdf', pdfFile(['Unit price 900 USD per laptop, 50 units']));
    expect(await run(doc)).toBe('ok');
    expect(await doc.reload()).toMatchObject({ text_status: 'ok', page_count: 1 });
  });

  test('DOCX: sections by heading', async () => {
    const doc = await attachment(
      'docx',
      docxFile([{ heading: 'Pricing' }, { text: 'Laptop: 900 USD each, valid for 60 days.' }])
    );
    expect(await run(doc)).toBe('ok');
    expect(await pagesOf(doc)).toEqual([
      expect.objectContaining({
        locator: 'section 1: Pricing',
        content: 'Pricing\nLaptop: 900 USD each, valid for 60 days.',
      }),
    ]);
  });

  test('XLSX and CSV: rows with their cell range', async () => {
    const rows = [
      ['Item', 'Quantity', 'Unit price (USD)'],
      ['Laptop', 50, 900],
      ['Docking station', 50, 120],
    ];
    const xlsx = await attachment('xlsx', xlsxFile({ Prices: rows }));
    const csv = await attachment('csv', Buffer.from(rows.map((r) => r.join(',')).join('\n')));
    await run(xlsx);
    await run(csv);
    const text =
      'Item | Quantity | Unit price (USD)\nLaptop | 50 | 900\nDocking station | 50 | 120';
    expect(await pagesOf(xlsx)).toEqual([
      expect.objectContaining({ locator: 'Prices!A1:C3', content: text, low_text: false }),
    ]);
    expect(await pagesOf(csv)).toEqual([
      expect.objectContaining({ locator: 'rows 1-3', content: text }),
    ]);
  });

  test('the email body is one page, never flagged as scanned, even when short', async () => {
    const body = await Document.create({
      email_reply_id: reply.id,
      source: 'email_body',
      mime_type: 'text/plain',
      size_bytes: 10,
      sha256: 'x'.repeat(64),
      status: 'stored',
      text_status: 'pending',
    });
    await reply.update({ body: 'See attached.' });
    expect(await run(body)).toBe('ok');
    expect(await pagesOf(body)).toEqual([
      {
        position: 1,
        locator: 'email body',
        content: 'See attached.',
        char_count: 13,
        low_text: false,
      },
    ]);
  });

  test('an image is one empty page for OCR later', async () => {
    const doc = await attachment('png', files.png);
    expect(await run(doc)).toBe('low_text');
    expect(await pagesOf(doc)).toEqual([
      expect.objectContaining({ locator: 'image', content: '', low_text: true }),
    ]);
  });
});

describe('failures', () => {
  test('an encrypted PDF fails as encrypted, with no pages', async () => {
    const doc = await attachment('pdf', pdfFile(['secret'], { encrypted: true }));
    expect(await run(doc)).toBe('failed');
    expect(await doc.reload()).toMatchObject({
      text_status: 'failed',
      text_error: 'encrypted',
      page_count: null,
    });
    expect(await DocumentPage.count()).toBe(0);
  });

  test('a stored file whose bytes changed is not read (checksum_mismatch)', async () => {
    const doc = await attachment('pdf', pdfFile(['Unit price 900 USD per laptop, 50 units']));
    await doc.update({ sha256: storage.sha256(Buffer.from('something else')) });
    expect(await run(doc)).toBe('failed');
    expect((await doc.reload()).text_error).toBe('checksum_mismatch');
  });

  test('a stored file that is missing fails as file_missing', async () => {
    const content = pdfFile(['A file that will be deleted from storage']);
    const doc = await attachment('pdf', content);
    fs.rmSync(storage.pathOf(doc.storage_key));
    expect(await run(doc)).toBe('failed');
    expect((await doc.reload()).text_error).toBe('file_missing');
  });

  test('a database failure is temporary: the job throws (to be retried) and nothing is written', async () => {
    const doc = await attachment('pdf', pdfFile(['Unit price 900 USD per laptop, 50 units']));
    const spy = jest
      .spyOn(DocumentPage, 'bulkCreate')
      .mockRejectedValueOnce(new Error('connection terminated'));
    try {
      await expect(run(doc)).rejects.toThrow('connection terminated');
    } finally {
      spy.mockRestore();
    }
    expect((await doc.reload()).text_status).toBe('pending');
    expect(await run(doc)).toBe('ok'); // the retry
  });

  test('after its last retry the document is marked failed instead of waiting forever', async () => {
    const doc = await attachment('pdf', pdfFile(['x']));
    const job = { id: 'j', data: { document_id: doc.id }, attemptsMade: 2, opts: { attempts: 3 } };
    await handleFailedDocumentJob(job, new Error('boom'));
    expect((await doc.reload()).text_status).toBe('pending'); // retries left
    await handleFailedDocumentJob({ ...job, attemptsMade: 3 }, new Error('boom'));
    expect(await doc.reload()).toMatchObject({
      text_status: 'failed',
      text_error: 'processing_failed',
    });
  });
});

describe('idempotence', () => {
  test('a second run of the same job changes nothing', async () => {
    const doc = await attachment(
      'pdf',
      pdfFile([
        'Unit price 900 USD per laptop, 50 units',
        'Delivery within 21 days of the order date',
      ])
    );
    await run(doc);
    const before = await pagesOf(doc);
    expect(await run(doc)).toBe('skipped');
    expect(await pagesOf(doc)).toEqual(before);
    expect(await DocumentPage.count()).toBe(2);
  });

  test('two runs at the same moment store one set of pages', async () => {
    const doc = await attachment(
      'pdf',
      pdfFile([
        'Unit price 900 USD per laptop, 50 units',
        'Delivery within 21 days of the order date',
      ])
    );
    await Promise.all([run(doc), run(doc)]);
    expect(await DocumentPage.count()).toBe(2);
  });

  test('rejected and unknown documents are skipped', async () => {
    const rejected = await Document.create({
      email_reply_id: reply.id,
      source: 'attachment',
      size_bytes: 1,
      sha256: 'a'.repeat(64),
      status: 'rejected',
      reject_reason: 'type_not_allowed',
    });
    expect(await run(rejected)).toBe('skipped');
    expect(await processDocumentJob({ id: 'x', data: { document_id: 999999 } })).toBe('skipped');
  });
});

test('at start-up, stored documents never read (from before P1.6) are marked pending and queued', async () => {
  await documentQueue().obliterate({ force: true });
  const old = await attachment('pdf', pdfFile(['From before P1.6']), { text_status: null });
  const waiting = await attachment('csv', Buffer.from('a,b'));
  const done = await attachment('csv', Buffer.from('c,d'), { text_status: 'ok' });
  await Document.create({
    email_reply_id: reply.id,
    source: 'attachment',
    size_bytes: 1,
    sha256: 'b'.repeat(64),
    status: 'rejected',
    reject_reason: 'empty',
  });

  expect(await requeuePendingDocuments()).toBe(2);
  expect((await old.reload()).text_status).toBe('pending');
  expect((await done.reload()).text_status).toBe('ok');
  const jobs = await documentQueue().getJobs(['waiting']);
  expect(jobs.map((j) => j.id).sort()).toEqual(
    [`document-${old.id}`, `document-${waiting.id}`].sort()
  );

  // Running it again queues nothing new: the job ids are the same.
  await requeuePendingDocuments();
  expect((await documentQueue().getJobCounts('waiting')).waiting).toBe(2);
});

test('logs ids and counts, never the text', async () => {
  const ok = await attachment('pdf', pdfFile(['Confidential price 424242 USD per laptop']));
  const bad = await attachment('pdf', pdfFile(['Confidential 424242'], { encrypted: true }));
  await run(ok);
  await run(bad);
  const logged = JSON.stringify([
    logger.info.mock.calls,
    logger.warn.mock.calls,
    logger.error.mock.calls,
  ]);
  expect(logged).not.toContain('424242');
  expect(logged).not.toContain('offer.pdf');
  expect(logged).toContain(`"documentId":${ok.id}`);
  expect(logged).toContain('"textError":"encrypted"');
});
