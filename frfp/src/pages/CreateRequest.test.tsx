import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../api/axiosInstance';
import CreateRequest from './CreateRequest';

vi.mock('../api/axiosInstance', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const vendors = [
  { id: 2, vendor_name: 'Acme', vendor_email: 'sales@acme.example' },
  { id: 5, vendor_name: 'Globex', vendor_email: 'rfp@globex.example' },
];

beforeEach(() => {
  vi.mocked(axiosInstance.get).mockResolvedValue({ data: { data: vendors } });
  vi.mocked(axiosInstance.post).mockImplementation(async (url: string) => {
    if (url === '/api/v1/request-proposal') {
      return { data: { data: { title: '50 laptops' }, record_id: 7 } };
    }
    return { data: { success: true, message: 'Emails sent successfully', failed: [] } };
  });
});

async function generateRfpAndSelectAcme() {
  render(<CreateRequest />);
  fireEvent.change(screen.getByPlaceholderText(/describe your procurement/i), {
    target: { value: '50 laptops' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: /Acme/ }));
}

test('sends only the RFP id and the selected vendor ids', async () => {
  await generateRfpAndSelectAcme();
  fireEvent.click(screen.getByRole('button', { name: 'Send Email' }));

  expect(await screen.findByText('Emails sent successfully')).toBeInTheDocument();
  expect(axiosInstance.post).toHaveBeenLastCalledWith('/api/v1/send-email', {
    rfp_id: 7,
    vendor_ids: [2],
  });
});

test('shows which vendors could not be reached', async () => {
  await generateRfpAndSelectAcme();
  vi.mocked(axiosInstance.post).mockResolvedValueOnce({
    data: { success: true, message: 'Some emails could not be sent', failed: ['sales@acme.example'] },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send Email' }));

  expect(
    await screen.findByText('Some emails could not be sent: sales@acme.example')
  ).toBeInTheDocument();
});

test('reports a failed request instead of claiming success', async () => {
  await generateRfpAndSelectAcme();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(axiosInstance.post).mockRejectedValueOnce(new Error('Network Error'));
  fireEvent.click(screen.getByRole('button', { name: 'Send Email' }));

  expect(await screen.findByText('Emails could not be sent')).toBeInTheDocument();
  expect(screen.queryByText('Emails sent successfully')).not.toBeInTheDocument();
});
