import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../api/axiosInstance';
import type { ExtractedField, ProposalExtraction } from '../api/proposals';
import ProposalReview from './ProposalReview';
import { findQuote, formatValue } from '../utils/reviewText';

vi.mock('../api/axiosInstance', () => ({
  default: { get: vi.fn(), patch: vi.fn(), post: vi.fn() },
}));

const get = vi.mocked(axiosInstance.get);
const patch = vi.mocked(axiosInstance.patch);
const post = vi.mocked(axiosInstance.post);

const field = (over: Partial<ExtractedField>): ExtractedField => ({
  id: 1,
  field_key: 'total_price',
  item_index: 0,
  requirement: null,
  value: 62500,
  unit: 'USD',
  verification: 'verified',
  verification_note: null,
  ai: null,
  review: null,
  updated_at: '2026-12-22T10:00:00.000Z',
  evidence: {
    document_id: 10,
    filename: 'quote.pdf',
    source: 'attachment',
    locator: 'page 1',
    quote: 'Total price: USD 62,500',
  },
  ...over,
});

const extraction = (
  over: Partial<ProposalExtraction['proposal']> = {},
  fields?: ExtractedField[]
): ProposalExtraction => ({
  proposal: { id: 3, rfp_id: 7, status: 'needs_review', ...over },
  current: {
    id: 1,
    status: 'succeeded',
    error_code: null,
    prompt_version: 'extract_proposal@v1',
    model: 'm',
    page_count: 2,
    created_at: '2026-12-22T10:00:00.000Z',
    fields: fields ?? [
      field({}),
      field({
        id: 2,
        field_key: 'warranty_months',
        value: 60,
        unit: 'months',
        verification: 'quote_not_found',
        verification_note: 'quote not found on the page',
        evidence: {
          document_id: 11,
          filename: null,
          source: 'email_body',
          locator: 'email body',
          quote: '5 years warranty',
        },
      }),
      field({
        id: 3,
        field_key: 'delivery_days',
        value: null,
        unit: null,
        verification: 'missing',
        evidence: null,
      }),
      field({
        id: 4,
        field_key: 'line_item',
        value: { description: 'Laptop', quantity: 50, unit_price: 1250, line_total: 62500 },
        evidence: null,
      }),
      field({
        id: 5,
        field_key: 'requirement',
        requirement: { id: 9, description: 'RAM', is_mandatory: true },
        value: 32,
        unit: 'GB',
        evidence: null,
      }),
    ],
  },
  runs: [],
});

const ok = (data: unknown) => Promise.resolve({ data: { data } });

function renderPage() {
  return render(
    <MemoryRouter initialEntries={['/proposals/3/review']}>
      <Routes>
        <Route path="/proposals/:id/review" element={<ProposalReview />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  get.mockReset();
  patch.mockReset();
  post.mockReset();
});

test('shows each value with its status and quote, grouped, and can show only those to check', async () => {
  get.mockReturnValue(ok(extraction()) as never);
  renderPage();

  expect(await screen.findByText('Commercial terms')).toBeInTheDocument();
  expect(screen.getByText('Line items')).toBeInTheDocument();
  expect(screen.getByText('RAM (mandatory)')).toBeInTheDocument();
  const total = screen.getByTestId('field-1');
  expect(total).toHaveTextContent('Total price62,500 USDVerified by code');
  expect(within(total).getByText('Total price: USD 62,500')).toBeInTheDocument();
  expect(screen.getByTestId('field-2')).toHaveTextContent('Check: quote not found on the page');
  expect(screen.getByTestId('field-3')).toHaveTextContent('DeliveryNot statedNot stated');
  expect(screen.getByTestId('field-4')).toHaveTextContent('Laptop: 50 × 1,250 = 62,500 USD');
  expect(screen.getByText('1 value(s) need checking.')).toBeInTheDocument();

  fireEvent.click(screen.getByLabelText('Only values that need checking'));
  expect(screen.queryByTestId('field-1')).not.toBeInTheDocument();
  expect(screen.getByTestId('field-2')).toBeInTheDocument();
});

test('"Open page" shows the stored page with the quote highlighted', async () => {
  get.mockImplementation(((url: string) =>
    url.includes('/documents/10/pages')
      ? ok({
          document: { id: 10, filename: 'quote.pdf', source: 'attachment' },
          pages: [
            {
              position: 1,
              locator: 'page 1',
              content: 'Intro.\nTotal  price: usd 62,500 for all.',
              low_text: false,
            },
          ],
        })
      : url.includes('/documents/11/pages')
        ? ok({
            document: { id: 11, filename: null, source: 'email_body' },
            pages: [{ position: 1, locator: 'email body', content: 'Dear buyer', low_text: false }],
          })
        : ok(extraction())) as never);
  renderPage();

  fireEvent.click(within(await screen.findByTestId('field-1')).getByText('Open page'));
  // The exact characters of the page (two spaces, lower case), not the quote.
  const mark = await waitFor(() => {
    const m = document.querySelector('mark');
    expect(m).not.toBeNull();
    return m!;
  });
  expect(mark.textContent).toBe('Total  price: usd 62,500');
  expect(screen.getByText('quote.pdf, page 1')).toBeInTheDocument();

  fireEvent.click(within(screen.getByTestId('field-2')).getByText('Open page'));
  expect(
    await screen.findByText('The quoted words were not found on this page.')
  ).toBeInTheDocument();
  expect(screen.getByText('Email text, email body')).toBeInTheDocument();
});

test('confirm sends the field and its updated_at, then reloads', async () => {
  get.mockReturnValue(ok(extraction()) as never);
  patch.mockReturnValue(ok({ field_id: 2, proposal_status: 'needs_review' }) as never);
  renderPage();

  fireEvent.click(within(await screen.findByTestId('field-2')).getByText('Confirm'));
  expect(await screen.findByText('Value confirmed.')).toBeInTheDocument();
  expect(patch).toHaveBeenCalledWith('/api/v1/extracted-fields/2', {
    action: 'confirm',
    updated_at: '2026-12-22T10:00:00.000Z',
  });
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
});

test('a correction sends a typed value and the note', async () => {
  get.mockReturnValue(ok(extraction()) as never);
  patch.mockReturnValue(ok({ field_id: 1, proposal_status: 'needs_review' }) as never);
  renderPage();

  const total = await screen.findByTestId('field-1');
  fireEvent.click(within(total).getByText('Correct'));
  fireEvent.change(within(total).getByLabelText('New value'), { target: { value: '60000' } });
  fireEvent.change(within(total).getByLabelText('Note'), { target: { value: ' after discount ' } });
  fireEvent.click(within(total).getByText('Save correction'));

  expect(await screen.findByText('Value corrected.')).toBeInTheDocument();
  expect(patch).toHaveBeenCalledWith('/api/v1/extracted-fields/1', {
    action: 'edit',
    value: 60000,
    unit: null,
    note: 'after discount',
    updated_at: '2026-12-22T10:00:00.000Z',
  });
});

test('a line item, a requirement with its unit, and "not stated"', async () => {
  get.mockReturnValue(ok(extraction()) as never);
  patch.mockReturnValue(ok({ field_id: 1, proposal_status: 'needs_review' }) as never);
  renderPage();

  const item = await screen.findByTestId('field-4');
  fireEvent.click(within(item).getByText('Correct'));
  fireEvent.change(within(item).getByLabelText('unit price'), { target: { value: '1200' } });
  fireEvent.change(within(item).getByLabelText('line total'), { target: { value: '' } });
  fireEvent.click(within(item).getByText('Save correction'));
  await waitFor(() => expect(patch).toHaveBeenCalledTimes(1));
  expect(patch.mock.calls[0][1]).toMatchObject({
    value: { description: 'Laptop', quantity: 50, unit_price: 1200, line_total: null },
  });

  const ram = await screen.findByTestId('field-5');
  fireEvent.click(within(ram).getByText('Correct'));
  fireEvent.change(within(ram).getByLabelText('New value'), { target: { value: '16' } });
  fireEvent.change(within(ram).getByLabelText('Unit'), { target: { value: 'GB' } });
  fireEvent.click(within(ram).getByText('Save correction'));
  await waitFor(() => expect(patch).toHaveBeenCalledTimes(2));
  expect(patch.mock.calls[1][1]).toMatchObject({ value: 16, unit: 'GB' });

  const total = await screen.findByTestId('field-1');
  fireEvent.click(within(total).getByText('Correct'));
  fireEvent.click(within(total).getByLabelText('The vendor does not state this'));
  fireEvent.click(within(total).getByText('Save correction'));
  await waitFor(() => expect(patch).toHaveBeenCalledTimes(3));
  expect(patch.mock.calls[2][1]).toMatchObject({ action: 'edit', value: null });
});

test("someone else's change: the server's message, and the page reloads", async () => {
  get.mockReturnValue(ok(extraction()) as never);
  patch.mockRejectedValue({
    response: {
      data: { message: 'Someone else changed this value meanwhile; reload the page to see it' },
    },
  });
  renderPage();

  fireEvent.click(within(await screen.findByTestId('field-2')).getByText('Confirm'));
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Someone else changed this value meanwhile'
  );
  await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
});

test('"Mark review complete" waits until no value needs checking', async () => {
  get.mockReturnValueOnce(ok(extraction()) as never);
  renderPage();
  expect(await screen.findByText('Mark review complete')).toBeDisabled();

  const checked = extraction().current!.fields.map((f) =>
    f.id === 2 ? { ...f, verification: 'human_verified' as const } : f
  );
  get.mockReturnValue(ok(extraction({}, checked)) as never);
  post.mockReturnValue(ok({ status: 'verified' }) as never);
  fireEvent.click(within(screen.getByTestId('field-2')).getByText('Confirm'));
  patch.mockReturnValue(ok({}) as never);
  await waitFor(() => expect(screen.getByText('Mark review complete')).toBeEnabled());
  fireEvent.click(screen.getByText('Mark review complete'));
  expect(await screen.findByText('Review complete.')).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith('/api/v1/proposals/3/review-complete', {});
});

test('while new documents are extracted, nothing can be changed', async () => {
  get.mockReturnValue(ok(extraction({ status: 'processing' })) as never);
  renderPage();
  expect(await screen.findByText(/New documents are being read/)).toBeInTheDocument();
  expect(screen.queryByText('Confirm')).not.toBeInTheDocument();
  expect(screen.queryByText('Correct')).not.toBeInTheDocument();
  expect(screen.queryByText('Mark review complete')).not.toBeInTheDocument();
});

test('a corrected value shows what the AI read and who corrected it', async () => {
  get.mockReturnValue(
    ok(
      extraction({}, [
        field({
          value: 60000,
          verification: 'human_edited',
          ai: { value: 62500, unit: 'USD', verification: 'verified' },
          review: { by: { id: 2, name: 'Bea' }, at: '2026-12-22T11:00:00.000Z', note: 'discount' },
        }),
      ])
    ) as never
  );
  renderPage();
  const row = await screen.findByTestId('field-1');
  expect(row).toHaveTextContent('The AI read: 62,500 USD (verified by code)');
  expect(row).toHaveTextContent(/Corrected by Bea on .*: discount/);
  expect(within(row).queryByText('Confirm')).not.toBeInTheDocument();
  expect(within(row).getByText('Edit again')).toBeInTheDocument();
});

test('a load failure is shown', async () => {
  get.mockRejectedValue({ response: { data: { message: 'Proposal not found' } } });
  renderPage();
  expect(await screen.findByRole('alert')).toHaveTextContent('Proposal not found');
});

test('findQuote ignores case and runs of spaces; formatValue reads values', () => {
  expect(findQuote('a  Total\nPrice: 5', 'total price: 5')).toEqual([3, 17]);
  expect(findQuote('abc', 'xyz')).toBeNull();
  expect(findQuote('a.b', 'a.b')).toEqual([0, 3]);
  expect(formatValue({ field_key: 'prices_include_tax', value: false, unit: null })).toBe('No');
  expect(formatValue({ field_key: 'x', value: null, unit: 'USD' })).toBe('Not stated');
});
