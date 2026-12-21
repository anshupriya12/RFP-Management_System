import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../api/axiosInstance';
import CreateRequest from './CreateRequest';

vi.mock('../api/axiosInstance', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const vendors = [
  { id: 2, vendor_name: 'Acme', vendor_email: 'sales@acme.example' },
  { id: 5, vendor_name: 'Globex', vendor_email: 'rfp@globex.example' },
];

const apiError = (status: number, message: string) => ({
  response: { status, data: { success: false, message } },
});

// A promise the test resolves or rejects itself, to look at the page while a request runs.
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.mocked(axiosInstance.get)
    .mockReset()
    .mockResolvedValue({ data: { data: vendors } });
  vi.mocked(axiosInstance.post)
    .mockReset()
    .mockImplementation(async (url: string) => {
      if (url === '/api/v1/request-proposal') {
        return { data: { data: { id: 7, rfp: { title: '50 laptops' } } } };
      }
      return {
        data: {
          success: true,
          message: 'Emails sent successfully',
          data: { sent_vendors: ['sales@acme.example'], message_ids: ['m1'], failed: [] },
        },
      };
    });
});

const typeRequest = (text: string) =>
  fireEvent.change(screen.getByPlaceholderText(/describe your procurement/i), {
    target: { value: text },
  });
const generate = () => fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

async function generateRfpAndSelectAcme() {
  render(<CreateRequest />);
  typeRequest('50 laptops');
  generate();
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
    data: {
      success: true,
      message: 'Some emails could not be sent',
      data: { sent_vendors: [], message_ids: [], failed: ['sales@acme.example'] },
    },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Send Email' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Some emails could not be sent: sales@acme.example'
  );
});

test('a failed send shows the server message, clears the loader and re-enables the button', async () => {
  await generateRfpAndSelectAcme();
  const send = deferred<never>();
  vi.mocked(axiosInstance.post).mockReturnValueOnce(send.promise);
  fireEvent.click(screen.getByRole('button', { name: 'Send Email' }));

  expect(screen.getByRole('button', { name: 'Send Email' })).toBeDisabled();
  expect(screen.getByRole('status')).toHaveTextContent('Sending emails...');

  await act(async () => send.reject(apiError(502, 'Failed to send emails')));

  expect(screen.getByRole('alert')).toHaveTextContent('Failed to send emails');
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Send Email' })).toBeEnabled();
  expect(screen.queryByText('Emails sent successfully')).not.toBeInTheDocument();
});

test('a network error without a server message falls back to a generic one', async () => {
  await generateRfpAndSelectAcme();
  vi.mocked(axiosInstance.post).mockRejectedValueOnce(new Error('Network Error'));
  fireEvent.click(screen.getByRole('button', { name: 'Send Email' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Emails could not be sent');
});

test('Send Email is disabled until a vendor is selected', async () => {
  render(<CreateRequest />);
  typeRequest('50 laptops');
  generate();

  const send = await screen.findByRole('button', { name: 'Send Email' });
  expect(send).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: /Globex/ }));
  expect(send).toBeEnabled();
});

test('Generate is disabled for an empty request and while generating', async () => {
  render(<CreateRequest />);
  expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled();

  const ai = deferred<unknown>();
  vi.mocked(axiosInstance.post).mockReturnValueOnce(ai.promise as never);
  typeRequest('50 laptops');
  generate();
  generate(); // a second click while the first runs does nothing

  expect(screen.getByRole('button', { name: 'Generate' })).toBeDisabled();
  expect(axiosInstance.post).toHaveBeenCalledTimes(1);
  await act(async () => ai.resolve({ data: { data: { id: 7, rfp: { title: '50 laptops' } } } }));
});

test('an AI error clears the loader, shows the message and keeps the request for another try', async () => {
  render(<CreateRequest />);
  const ai = deferred<never>();
  vi.mocked(axiosInstance.post).mockReturnValueOnce(ai.promise);
  typeRequest('50 laptops');
  generate();
  expect(screen.getByRole('status')).toHaveTextContent('AI is generating your RFP...');

  await act(async () =>
    ai.reject(apiError(502, 'The AI service could not generate the RFP. Please try again.'))
  );

  expect(screen.getByRole('alert')).toHaveTextContent(
    'The AI service could not generate the RFP. Please try again.'
  );
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.getByPlaceholderText(/describe your procurement/i)).toHaveValue('50 laptops');
  expect(screen.getByRole('button', { name: 'Generate' })).toBeEnabled();
  expect(screen.queryByText('Select Vendors')).not.toBeInTheDocument();
});

test('nested AI values (lists and objects) are shown as text instead of crashing the page', async () => {
  vi.mocked(axiosInstance.post).mockResolvedValueOnce({
    data: {
      data: {
        id: 7,
        rfp: {
          deliverables: ['50 laptops', '50 chargers'],
          timeline: { delivery: '30 days', installation: null },
          budget_model: '<img src=x onerror=alert(1)>',
          legal_notes: 'Not clarified by requester',
        },
      },
    },
  });
  render(<CreateRequest />);
  typeRequest('50 laptops');
  generate();

  expect(await screen.findByText('50 chargers')).toBeInTheDocument();
  // A list is shown as a bulleted list, an object as labelled items.
  const items = screen.getAllByRole('listitem').map((li) => li.textContent);
  expect(items).toEqual(['50 laptops', '50 chargers']);
  expect(screen.getByText('delivery')).toBeInTheDocument();
  expect(screen.getByText('30 days')).toBeInTheDocument();
  expect(screen.getByText('Not provided')).toBeInTheDocument();
  expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeInTheDocument(); // shown as text
  expect(document.querySelector('img')).toBeNull();
  expect(screen.getByText('Not clarified by requester')).toHaveClass('text-amber-600');
});

test('a vendor list that fails to load shows an error with a retry', async () => {
  vi.mocked(axiosInstance.get).mockRejectedValueOnce(apiError(500, 'Something went wrong'));
  render(<CreateRequest />);
  typeRequest('50 laptops');
  generate();

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Something went wrong');
  fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
  expect(await screen.findByRole('checkbox', { name: /Acme/ })).toBeInTheDocument();
});

test('the template modal shows load and save errors and stays open on a failed save', async () => {
  vi.mocked(axiosInstance.get).mockRejectedValueOnce(apiError(500, 'Template unavailable'));
  render(<CreateRequest />);
  fireEvent.click(screen.getByRole('button', { name: 'Select Template' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Template unavailable');

  vi.mocked(axiosInstance.post).mockRejectedValueOnce(apiError(400, 'fields must be an object'));
  fireEvent.click(screen.getByRole('button', { name: 'Save Template' }));

  expect(await screen.findByText('fields must be an object')).toBeInTheDocument();
  expect(screen.getByText('Select Procurement Template Fields')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Save Template' })).toBeEnabled();
});
