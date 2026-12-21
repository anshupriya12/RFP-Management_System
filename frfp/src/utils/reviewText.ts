import type { ExtractedField, LineItem } from '../api/proposals';

// Display helpers for the review page (P1.8).

const num = (n: number | null) => (n === null ? '?' : n.toLocaleString());

export function formatValue(field: Pick<ExtractedField, 'field_key' | 'value' | 'unit'>): string {
  const { value, unit } = field;
  if (value === null) return 'Not stated';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'object') {
    const item = value as LineItem;
    return `${item.description}: ${num(item.quantity)} × ${num(item.unit_price)} = ${num(item.line_total)}${unit ? ` ${unit}` : ''}`;
  }
  const shown = typeof value === 'number' ? value.toLocaleString() : value;
  return unit ? `${shown} ${unit}` : shown;
}

// The quote's position in the page text: case and runs of spaces ignored. null if absent.
export function findQuote(content: string, quote: string): [number, number] | null {
  const words = quote.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return null;
  const pattern = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  const match = new RegExp(pattern, 'i').exec(content);
  return match ? [match.index, match.index + match[0].length] : null;
}
