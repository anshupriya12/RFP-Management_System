import { describe, expect, test } from 'vitest';
import { isValidEmail } from './EmailValid';

describe('isValidEmail', () => {
  test.each(['sales@acme.example', 'first.last+rfp@sub.vendor.co.uk'])('accepts %s', (email) => {
    expect(isValidEmail(email)).toBe(true);
  });

  test.each(['', 'acme.example', 'sales@', '@acme.example', 'sales@acme', 'sa les@acme.example'])(
    'rejects "%s"',
    (email) => {
      expect(isValidEmail(email)).toBe(false);
    }
  );
});
