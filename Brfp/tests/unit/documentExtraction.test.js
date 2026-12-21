// Text extraction (P1.6): every extractor run the way production runs it, in its own process
// (runExtraction), on real files built in memory; and the limits that protect the worker.
const path = require('path');
const { runExtraction } = require('../../src/services/documents/runExtraction');
const { extractPages, MAX_UNPACKED_BYTES } = require('../../src/services/documents/extract');
const { toPages, cleanText, LOW_TEXT_CHARS } = require('../../src/services/documents/pages');
const { sectionsFromHtml } = require('../../src/services/documents/docxText');
const { columnName, guessDelimiter } = require('../../src/services/documents/sheetText');
const { pdfFile } = require('../support/pdfFile');
const { docxFile, xlsxFile } = require('../support/officeFiles');

const child = (name) => path.join(__dirname, '../support/extractionProcesses', name);
const failsWith = (promise, code) =>
  expect(promise).rejects.toMatchObject({ name: 'ExtractionError', code });

describe('PDF', () => {
  test('one page of text per PDF page, located by page number', async () => {
    const pages = await runExtraction(
      'pdf',
      pdfFile(['Unit price 900 USD per laptop', 'Delivery within 21 days (DAP Berlin)'])
    );
    expect(pages).toEqual([
      { locator: 'page 1', content: 'Unit price 900 USD per laptop' },
      { locator: 'page 2', content: 'Delivery within 21 days (DAP Berlin)' },
    ]);
  });

  test('a page without text (scanned) is kept as an empty page, in its place', async () => {
    const pages = toPages(
      await runExtraction(
        'pdf',
        pdfFile([
          'Price list for all items in the offer',
          '',
          'Warranty: 3 years on all parts and labour',
        ])
      )
    );
    expect(pages.map((p) => [p.locator, p.low_text])).toEqual([
      ['page 1', false],
      ['page 2', true],
      ['page 3', false],
    ]);
  });

  test('a password-protected PDF fails as encrypted', async () => {
    await failsWith(runExtraction('pdf', pdfFile(['secret'], { encrypted: true })), 'encrypted');
  });

  test('a damaged PDF fails as unreadable', async () => {
    await failsWith(
      runExtraction('pdf', Buffer.from('%PDF-1.4\nthis is not a PDF body')),
      'unreadable'
    );
  });
});

describe('DOCX', () => {
  test('one page per section between headings; tables keep their rows', async () => {
    const pages = await runExtraction(
      'docx',
      docxFile([
        { text: 'Thank you for the invitation.' },
        { heading: 'Pricing' },
        { text: 'All prices in USD & excluding VAT.' },
        {
          table: [
            ['Item', 'Qty', 'Unit price'],
            ['Laptop', '50', '900'],
          ],
        },
        { heading: 'Delivery' },
        { text: 'Within 21 days.' },
      ])
    );
    expect(pages.map((p) => p.locator)).toEqual([
      'section 1',
      'section 2: Pricing',
      'section 3: Delivery',
    ]);
    expect(cleanText(pages[1].content)).toBe(
      'Pricing\nAll prices in USD & excluding VAT.\nItem | Qty | Unit price\nLaptop | 50 | 900'
    );
    expect(cleanText(pages[2].content)).toBe('Delivery\nWithin 21 days.');
  });

  test('a document that starts with a heading has no empty first section', () => {
    expect(sectionsFromHtml('<h1>Offer</h1><p>Text</p>').map((s) => s.locator)).toEqual([
      'section 1: Offer',
    ]);
  });

  test('an archive that would unpack to more than the limit is refused before it is parsed', async () => {
    const file = docxFile([{ text: 'small' }]);
    // Make the archive's index claim a huge unpacked size for its first entry (a "zip bomb").
    const central = file.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    file.writeUInt32LE(MAX_UNPACKED_BYTES + 1, central + 24);
    await failsWith(extractPages('docx', file), 'too_large_unpacked');
    await failsWith(extractPages('xlsx', file), 'too_large_unpacked');
  });

  test('a file that is not a ZIP archive fails as unreadable', async () => {
    await failsWith(extractPages('docx', Buffer.from('not a zip')), 'unreadable');
  });
});

describe('XLSX and CSV', () => {
  test('every sheet is read; rows keep their cells and numbers their value', async () => {
    const pages = await runExtraction(
      'xlsx',
      xlsxFile({
        Prices: [
          ['Item', 'Unit price'],
          ['Laptop', 900],
          ['Dock', 120.5],
        ],
        'Terms & notes': [['Payment', 'Net 30']],
      })
    );
    expect(pages).toEqual([
      { locator: 'Prices!A1:B3', content: 'Item | Unit price\nLaptop | 900\nDock | 120.5' },
      { locator: "'Terms & notes'!A1:B1", content: 'Payment | Net 30' },
    ]);
  });

  test('a long sheet is split into pages of 200 rows with exact ranges', async () => {
    const rows = [
      ['Item', 'Price'],
      ...Array.from({ length: 449 }, (_, i) => [`Item ${i + 1}`, i + 1]),
    ];
    const pages = await runExtraction('xlsx', xlsxFile({ Prices: rows }));
    expect(pages.map((p) => p.locator)).toEqual([
      'Prices!A1:B200',
      'Prices!A201:B400',
      'Prices!A401:B450',
    ]);
    expect(pages[2].content.split('\n').at(-1)).toBe('Item 449 | 449');
  });

  test('empty rows are left out of the text but still counted in the range', async () => {
    const [page] = await runExtraction('xlsx', xlsxFile({ S: [['a'], null, ['b']] }));
    expect(page).toEqual({ locator: 'S!A1:A3', content: 'a\nb' });
  });

  test('CSV with commas, semicolons or tabs; quoted cells stay whole', async () => {
    expect(await runExtraction('csv', Buffer.from('Item,Note\nLaptop,"fast, light"\n'))).toEqual([
      { locator: 'rows 1-2', content: 'Item | Note\nLaptop | fast, light' },
    ]);
    expect(await runExtraction('csv', Buffer.from('\uFEFFItem;Price\nLaptop;900,50\n'))).toEqual([
      { locator: 'rows 1-2', content: 'Item | Price\nLaptop | 900,50' },
    ]);
    expect(guessDelimiter('a\tb\tc\n1\t2\t3')).toBe('\t');
  });

  test('column names', () => {
    expect([1, 26, 27, 52, 703].map(columnName)).toEqual(['A', 'Z', 'AA', 'AZ', 'AAA']);
  });
});

describe('the extraction process protects the worker', () => {
  test('a parser that hangs is stopped after the timeout', async () => {
    const started = Date.now();
    await failsWith(
      runExtraction('pdf', Buffer.from('x'), { script: child('hang.js'), timeoutMs: 300 }),
      'timeout'
    );
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test('a parser that crashes or exits fails the document, not the process', async () => {
    await failsWith(
      runExtraction('pdf', Buffer.from('x'), { script: child('crash.js') }),
      'parser_crashed'
    );
    await failsWith(
      runExtraction('pdf', Buffer.from('x'), { script: child('exit.js') }),
      'parser_crashed'
    );
  });

  test('a parser that uses too much memory is stopped at the heap limit', async () => {
    await failsWith(
      runExtraction('pdf', Buffer.from('x'), { script: child('memory.js'), maxHeapMb: 32 }),
      'parser_crashed'
    );
  }, 30000);

  test("the caller's buffer stays usable after it was sent to the process", async () => {
    const file = pdfFile(['Unit price 900 USD per laptop']);
    const before = Buffer.from(file);
    await runExtraction('pdf', file);
    expect(file.equals(before)).toBe(true);
  });
});

describe('page rules', () => {
  test('text is stored normalised: NFC, no NUL bytes, no Windows line endings', () => {
    expect(cleanText('Cafe\u0301\u0000 \r\nline\r\n\r\n\r\n\r\nend  ')).toBe('Café\nline\n\nend');
  });

  test(`a page with fewer than ${LOW_TEXT_CHARS} visible characters is low_text`, () => {
    const pages = toPages([
      { locator: 'page 1', content: 'x'.repeat(LOW_TEXT_CHARS - 1) + '   \n ' },
      { locator: 'page 2', content: 'x'.repeat(LOW_TEXT_CHARS) },
    ]);
    expect(pages).toEqual([
      expect.objectContaining({
        position: 1,
        locator: 'page 1',
        char_count: LOW_TEXT_CHARS - 1,
        low_text: true,
      }),
      expect.objectContaining({
        position: 2,
        locator: 'page 2',
        char_count: LOW_TEXT_CHARS,
        low_text: false,
      }),
    ]);
  });

  test('a document with no pages becomes one empty page, so it is flagged rather than lost', () => {
    expect(toPages([])).toEqual([
      { position: 1, locator: 'document', content: '', char_count: 0, low_text: true },
    ]);
  });
});
