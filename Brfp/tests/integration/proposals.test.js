// Reading received proposals and downloading their files (P1.5), against the real database and
// file storage. The proposals are created the way production creates them: by ingesting emails.
const fs = require('fs');
const MailComposer = require('nodemailer/lib/mail-composer');

jest.mock('../../src/queue/emailQueue', () => ({ add: jest.fn(async () => ({})) }));
// Text extraction has its own tests (documentProcess.test.js); here only the queueing call.
jest.mock('../../src/queue/documentQueue', () => ({ queueDocuments: jest.fn(async () => {}) }));

const app = require('../../src/app');
const { sequelize } = require('../../src/config/db');
const { closeSessionStore } = require('../../src/config/session');
const { Vendor, RfpInvitation, Document } = require('../../src/models/index');
const { createRfp } = require('../../src/services/rfpService');
const { ingestEmail } = require('../../src/services/ingest/ingestEmail');
const { processDocumentJob } = require('../../src/workers/documentProcess');
const storage = require('../../src/services/storage');
const { loginAs } = require('../support/integrationAuth');
const files = require('../support/sampleFiles');

const TOKEN = '00112233445566778899';
let rfp;
let buyer;

const reply = (attachments, from = 'sales@acme.example') =>
  new MailComposer({
    from,
    to: `buyer+rfp-${TOKEN}@company.example`,
    subject: 'Our offer',
    text: 'Secret body text: price 123456',
    attachments,
    date: new Date('2026-12-22T10:00:00Z'),
  })
    .compile()
    .build();

beforeEach(async () => {
  await sequelize.truncate({ cascade: true, restartIdentity: true });
  buyer = await loginAs(app, 'buyer');
  rfp = await createRfp({ userPrompt: '50 laptops', sections: [] });
  await rfp.update({ status: 'sent' });
  const acme = await Vendor.create({
    vendor_name: 'Acme',
    vendor_email: 'sales@acme.example',
    description: 'IT',
  });
  await RfpInvitation.create({
    rfp_id: rfp.id,
    vendor_id: acme.id,
    status: 'sent',
    reply_token: TOKEN,
  });
  await ingestEmail(
    await reply([
      { filename: 'Angebot für Acme.pdf', content: files.pdf },
      { filename: 'setup.exe', content: files.exe },
    ])
  );
});

afterAll(async () => {
  await closeSessionStore();
  await sequelize.close();
});

describe('GET /rfps/:id/proposals', () => {
  test('lists each vendor’s proposal with its documents, without storage details or the email text', async () => {
    const res = await buyer.get(`/api/v1/rfps/${rfp.id}/proposals`);

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual([
      {
        id: 1,
        status: 'received',
        vendor: { id: 1, name: 'Acme', email: 'sales@acme.example' },
        last_received_at: '2026-12-22T10:00:00.000Z',
        extraction: null, // not extracted yet (P1.7)
        documents: [
          expect.objectContaining({
            source: 'email_body',
            filename: null,
            status: 'stored',
            downloadable: false,
            text_status: 'pending',
          }),
          expect.objectContaining({
            source: 'attachment',
            filename: 'Angebot für Acme.pdf',
            mime_type: 'application/pdf',
            size_bytes: files.pdf.length,
            status: 'stored',
            reject_reason: null,
            received_at: '2026-12-22T10:00:00.000Z',
            downloadable: true,
            text_status: 'pending',
            text_error: null,
            page_count: null,
          }),
          expect.objectContaining({
            filename: 'setup.exe',
            status: 'rejected',
            reject_reason: 'type_not_allowed',
            downloadable: false,
            text_status: null,
          }),
        ],
      },
    ]);
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/storage_key|sha256|files\/|123456/);
  });

  test('an evaluator may read them; an unknown RFP is a 404', async () => {
    const evaluator = await loginAs(app, 'evaluator');
    expect((await evaluator.get(`/api/v1/rfps/${rfp.id}/proposals`)).status).toBe(200);
    expect((await buyer.get('/api/v1/rfps/999/proposals')).body).toMatchObject({
      code: 'NOT_FOUND',
    });
  });

  test('a reply from an unexpected sender is not listed as a proposal', async () => {
    await ingestEmail(
      await reply([{ filename: 'x.pdf', content: files.pdf }], 'mallory@evil.example')
    );
    const res = await buyer.get(`/api/v1/rfps/${rfp.id}/proposals`);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].documents).toHaveLength(3);
  });
});

describe('GET /documents/:id/download', () => {
  const docNamed = (filename) => Document.findOne({ where: { filename } });

  test('sends the exact bytes, as a download, with a safe type and no caching', async () => {
    const doc = await docNamed('Angebot für Acme.pdf');
    const res = await buyer
      .get(`/api/v1/documents/${doc.id}/download`)
      .buffer(true)
      .parse((r, cb) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect(res.body.equals(files.pdf)).toBe(true);
    expect(res.headers['content-type']).toBe('application/pdf');
    // Encoded by the content-disposition library (via res.attachment): read back, it is the name.
    const disposition = require('content-disposition').parse(res.headers['content-disposition']);
    expect(disposition).toEqual({
      type: 'attachment',
      parameters: { filename: 'Angebot für Acme.pdf' },
    });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  test('rejected attachments, the email text, unknown ids and bad ids have nothing to download', async () => {
    const rejected = await docNamed('setup.exe');
    const body = await Document.findOne({ where: { source: 'email_body' } });
    expect((await buyer.get(`/api/v1/documents/${rejected.id}/download`)).status).toBe(404);
    expect((await buyer.get(`/api/v1/documents/${body.id}/download`)).status).toBe(404);
    expect((await buyer.get('/api/v1/documents/999/download')).status).toBe(404);
    expect((await buyer.get('/api/v1/documents/abc/download')).body).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  test('a file missing from storage is a generic server error, without paths in the response', async () => {
    const doc = await docNamed('Angebot für Acme.pdf');
    fs.rmSync(storage.pathOf(doc.storage_key));

    const res = await buyer.get(`/api/v1/documents/${doc.id}/download`);
    expect(res.status).toBe(500);
    expect(res.body).toMatchObject({ success: false, code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(res.body)).not.toMatch(/files|ENOENT|storage/i);
  });
});

describe('GET /documents/:id/pages', () => {
  test('returns the text read from a document, page by page with its locator', async () => {
    const body = await Document.findOne({ where: { source: 'email_body' } });
    expect((await buyer.get(`/api/v1/documents/${body.id}/pages`)).body.data).toEqual({
      document: {
        id: body.id,
        filename: null,
        source: 'email_body',
        text_status: 'pending',
        text_error: null,
        page_count: null,
      },
      pages: [], // not read yet
    });

    await processDocumentJob({ id: 't', data: { document_id: body.id } });
    const res = await buyer.get(`/api/v1/documents/${body.id}/pages`);
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      document: expect.objectContaining({ text_status: 'ok', page_count: 1 }),
      pages: [
        {
          position: 1,
          locator: 'email body',
          content: 'Secret body text: price 123456',
          char_count: 30,
          low_text: false,
        },
      ],
    });
    expect(JSON.stringify(res.body)).not.toMatch(/storage_key|sha256|document_id/);
  });

  test('an evaluator may read it; rejected attachments, unknown ids and bad ids are refused', async () => {
    const body = await Document.findOne({ where: { source: 'email_body' } });
    const evaluator = await loginAs(app, 'evaluator');
    expect((await evaluator.get(`/api/v1/documents/${body.id}/pages`)).status).toBe(200);
    const rejected = await Document.findOne({ where: { filename: 'setup.exe' } });
    expect((await buyer.get(`/api/v1/documents/${rejected.id}/pages`)).status).toBe(404);
    expect((await buyer.get('/api/v1/documents/999/pages')).status).toBe(404);
    expect((await buyer.get('/api/v1/documents/abc/pages')).body).toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });
});
