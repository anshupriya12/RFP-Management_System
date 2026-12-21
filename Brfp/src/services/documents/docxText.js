// DOCX → one page per section (the text between headings), with mammoth. Tables are kept as
// rows, cells separated by " | ", so a price table still reads as a table.
const mammoth = require('mammoth');

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (text) =>
  text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#')
      return String.fromCodePoint(
        e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
      );
    return ENTITIES[e.toLowerCase()] ?? m;
  });

// mammoth's HTML (p, h1–h6, ul/ol/li, table/tr/td, strong, em, a, br) → plain text.
function htmlToText(html) {
  const withTables = html.replace(/<tr[^>]*>([\s\S]*?)<\/tr>/g, (_, row) => {
    const cells = [...row.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) =>
      htmlToText(m[1]).replace(/\n+/g, ' ').trim()
    );
    return `${cells.join(' | ')}\n`;
  });
  return decode(
    withTables
      .replace(/<br\s*\/?>/g, '\n')
      .replace(/<\/(p|li|h[1-6]|table)>/g, '\n')
      .replace(/<[^>]+>/g, '')
  );
}

// Splits at headings. Text before the first heading is "section 1"; a heading starts the next
// section, named after it.
function sectionsFromHtml(html) {
  const sections = [];
  let current = { title: null, html: '' };
  const parts = html.split(/(<h[1-6][^>]*>[\s\S]*?<\/h[1-6]>)/);
  for (const part of parts) {
    const heading = /^<h[1-6][^>]*>([\s\S]*?)<\/h[1-6]>$/.exec(part);
    if (heading) {
      if (current.title !== null || htmlToText(current.html).trim()) sections.push(current);
      current = { title: htmlToText(heading[1]).trim(), html: part };
    } else {
      current.html += part;
    }
  }
  if (current.title !== null || htmlToText(current.html).trim()) sections.push(current);
  return sections.map((s, i) => ({
    locator: s.title ? `section ${i + 1}: ${s.title.slice(0, 80)}` : `section ${i + 1}`,
    content: htmlToText(s.html),
  }));
}

async function docxPages(buffer) {
  // Images are left out: they carry no text here (scanned pages are OCR's job, P2.4).
  const { value } = await mammoth.convertToHtml(
    { buffer },
    { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) }
  );
  return sectionsFromHtml(value.replace(/<img[^>]*>/g, ''));
}

module.exports = { docxPages, sectionsFromHtml, htmlToText };
