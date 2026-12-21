const { buildRfpEmailTemplate, buildRfpEmailText, escapeHtml, formatValue } = require('../../src/utils/emailTemplates');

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
    reference: 'RFP-2026-0007',
    title: 'Laptops <script>alert(1)</script>',
    submission_deadline: '2026-12-31',
    budget_amount: 4200000,
    currency: 'INR',
    sections: [
      { key: 'scope_of_work', title: 'Scope of work', content: '<img src=x onerror=alert(1)> within "30" days', source: 'ai' },
      { key: 'overview', title: 'Overview', content: null, source: 'ai' },
    ],
    requirements: [
      { description: 'RAM', comparator: '>=', target_value: 32, unit: 'GB', is_mandatory: true },
      { description: 'Docking station', comparator: null, target_value: null, unit: null, is_mandatory: false },
    ],
  });

  test('contains no markup from the vendor name, title or content', () => {
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<b>Evil</b>');
    expect(html).toContain('Hello <strong>&lt;b&gt;Evil&lt;/b&gt; &amp; Co</strong>');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; within &quot;30&quot; days');
  });

  test('shows the reference, deadline, filled sections and requirements', () => {
    expect(html).toContain('RFP-2026-0007: Laptops &lt;script&gt;');
    expect(html).toContain('2026-12-31');
    expect(html).toContain('Scope of work');
    expect(html).not.toContain('Overview'); // empty sections are left out
    expect(html).toContain('at least 32 GB');
    expect(html).toContain('Mandatory');
    expect(html).toContain('Optional');
  });

  test('never sends the internal budget to vendors', () => {
    expect(html).not.toContain('4200000');
    expect(html).not.toContain('INR');
  });
});

describe('buildRfpEmailText', () => {
  const text = buildRfpEmailText('Acme', {
    reference: 'RFP-2026-0007',
    title: 'Laptops',
    submission_deadline: '2026-12-31',
    budget_amount: 4200000,
    currency: 'INR',
    sections: [
      { key: 'scope_of_work', title: 'Scope of work', content: 'Supply 50 laptops.', source: 'ai' },
      { key: 'overview', title: 'Overview', content: null, source: 'ai' },
    ],
    requirements: [
      { description: 'RAM', comparator: '>=', target_value: 32, unit: 'GB', is_mandatory: true },
      { description: 'Carry case', comparator: null, target_value: null, unit: null, is_mandatory: false },
    ],
  });

  test('has the same content as the HTML email, as plain text', () => {
    expect(text).toContain('Hello Acme,');
    expect(text).toContain('RFP-2026-0007: Laptops');
    expect(text).toContain('Submission deadline: 2026-12-31');
    expect(text).toContain('SCOPE OF WORK\nSupply 50 laptops.');
    expect(text).toContain('1. RAM (at least 32 GB) [Mandatory]');
    expect(text).toContain('2. Carry case [Optional]');
    expect(text).not.toMatch(/<[a-z]/i);
  });

  test('leaves out empty sections and the internal budget', () => {
    expect(text).not.toContain('OVERVIEW');
    expect(text).not.toMatch(/4200000|4,200,000|INR/);
  });
});
