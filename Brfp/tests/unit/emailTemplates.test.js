const { buildRfpEmailTemplate, escapeHtml, formatValue } = require('../../src/utils/emailTemplates');

describe('escapeHtml', () => {
  test('escapes the five HTML-significant characters', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe(
      '&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;'
    );
  });

  test('converts non-strings to text', () => {
    expect(escapeHtml(50)).toBe('50');
  });
});

describe('formatValue', () => {
  test('joins lists and flattens nested objects into readable text', () => {
    expect(formatValue(['Laptop', 'Mouse'])).toBe('Laptop, Mouse');
    expect(formatValue({ ram_size: '16 GB', units: 50 })).toBe('ram size: 16 GB; units: 50');
    expect(formatValue({ items: ['A', 'B'] })).toBe('items: A, B');
  });

  test('renders missing values as empty text', () => {
    expect(formatValue(null)).toBe('');
    expect(formatValue(undefined)).toBe('');
  });
});

describe('buildRfpEmailTemplate', () => {
  const html = buildRfpEmailTemplate('<b>Evil</b> & Co', {
    '<script>alert(1)</script>': 'ok',
    delivery_terms: '<img src=x onerror=alert(1)> within "30" days',
    requirements: { ram: '16 GB', items: ['Laptop', 'Dock'] },
  });

  test('contains no markup from the vendor name, keys or values', () => {
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>Evil</b>');
  });

  test('shows the escaped text instead', () => {
    expect(html).toContain('Hello <strong>&lt;b&gt;Evil&lt;/b&gt; &amp; Co</strong>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; within &quot;30&quot; days');
    expect(html).toContain('delivery terms');
  });

  test('renders nested values as text, not [object Object]', () => {
    expect(html).toContain('ram: 16 GB; items: Laptop, Dock');
    expect(html).not.toContain('[object Object]');
  });
});
