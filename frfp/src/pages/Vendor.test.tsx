import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../api/axiosInstance';
import Vendor from './Vendor';

vi.mock('../api/axiosInstance', () => ({ default: { get: vi.fn(), post: vi.fn() } }));

const acme = {
  id: 1,
  vendor_name: 'Acme',
  vendor_email: 'sales@acme.example',
  description: 'Laptops',
};
const apiError = (status: number, message: string) => ({
  response: { status, data: { success: false, message } },
});

let vendors: (typeof acme)[];
let sessions: number;

beforeEach(() => {
  vendors = [acme];
  sessions = 0;
  vi.mocked(axiosInstance.get)
    .mockReset()
    .mockImplementation(async (url: string) => {
      if (url === '/api/v1/start-chat-session') {
        sessions += 1;
        return { data: { data: { conversation_id: `conv-${sessions}`, step: 0 } } };
      }
      return { data: { data: vendors } };
    });
  vi.mocked(axiosInstance.post)
    .mockReset()
    .mockImplementation(async (url: string, body: any) => {
      if (url === '/api/v1/enter-vendor') {
        vendors = [
          ...vendors,
          {
            id: 2,
            vendor_name: 'Globex',
            vendor_email: 'rfp@globex.example',
            description: body.description,
          },
        ];
        return { data: { success: true, message: 'Vendor created', data: vendors[1] } };
      }
      if (body.username) return { data: { data: { step: 1, vendor_name: body.username } } };
      return { data: { data: { step: 2, vendor_email: body.email } } };
    });
});

const input = () => screen.getByPlaceholderText('Type here...');
async function answer(text: string) {
  fireEvent.change(input(), { target: { value: text } });
  await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Send' })));
}
async function openChat() {
  render(<Vendor />);
  await screen.findByText('Acme');
  await act(async () => fireEvent.click(screen.getByRole('button', { name: '+ Create Vendor' })));
}

test('the old greeting is gone', async () => {
  await openChat();
  expect(screen.queryByText(/Aerchain/)).not.toBeInTheDocument();
  expect(screen.getByText('Enter the vendor name')).toBeInTheDocument();
});

test('a completed chat closes, refreshes the list and confirms the new vendor', async () => {
  await openChat();
  await answer('Globex');
  await answer('rfp@globex.example');
  await answer('Office chairs');

  expect(await screen.findByText('Globex was added.')).toBeInTheDocument();
  expect(screen.queryByPlaceholderText('Type here...')).not.toBeInTheDocument();
  expect(screen.getByText('rfp@globex.example')).toBeInTheDocument();
});

test('a duplicate email (409) shows the message and asks for the email again', async () => {
  await openChat();
  await answer('Globex');
  vi.mocked(axiosInstance.post).mockRejectedValueOnce(
    apiError(409, 'A vendor with this email already exists')
  );
  await answer('sales@acme.example');

  expect(screen.getByRole('alert')).toHaveTextContent('A vendor with this email already exists');
  expect(screen.queryByText('Enter a short description of the vendor')).not.toBeInTheDocument();

  await answer('rfp@globex.example'); // still the email step
  expect(axiosInstance.post).toHaveBeenLastCalledWith('/api/v1/create-vendor', {
    conversation_id: 'conv-1',
    email: 'rfp@globex.example',
  });
  expect(screen.getByText('Enter a short description of the vendor')).toBeInTheDocument();
});

test('a failed save keeps the chat open with the error, and Send works again', async () => {
  await openChat();
  await answer('Globex');
  await answer('rfp@globex.example');
  vi.mocked(axiosInstance.post).mockRejectedValueOnce(apiError(500, 'Something went wrong'));
  await answer('Office chairs');

  expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
  expect(input()).toBeInTheDocument();
  expect(input()).toHaveValue('Office chairs');
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  expect(screen.queryByText('Globex was added.')).not.toBeInTheDocument();
});

test('an expired session (410) starts a new one and says why', async () => {
  await openChat();
  vi.mocked(axiosInstance.post).mockRejectedValueOnce(
    apiError(410, 'This session has expired. Please start again.')
  );
  await answer('Globex');

  expect(await screen.findByRole('alert')).toHaveTextContent(
    'This session has expired. Please start again.'
  );
  expect(sessions).toBe(2);
  await answer('Globex');
  expect(axiosInstance.post).toHaveBeenLastCalledWith('/api/v1/create-vendor', {
    conversation_id: 'conv-2',
    username: 'Globex',
  });
});

test('Send is disabled while an answer is being saved', async () => {
  await openChat();
  let finish!: (v: unknown) => void;
  vi.mocked(axiosInstance.post).mockReturnValueOnce(new Promise((r) => (finish = r)) as never);
  fireEvent.change(input(), { target: { value: 'Globex' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));

  expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Send' }));
  expect(axiosInstance.post).toHaveBeenCalledTimes(1);
  await act(async () => finish({ data: { data: { step: 1, vendor_name: 'Globex' } } }));
  expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
});

test('a vendor list that fails to load shows the message and can be retried', async () => {
  vi.mocked(axiosInstance.get).mockRejectedValueOnce(apiError(500, 'Something went wrong'));
  render(<Vendor />);

  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByText('Acme')).toBeInTheDocument();
});

test('with no vendors yet, says how to add one', async () => {
  vendors = [];
  render(<Vendor />);
  expect(await screen.findByText(/No vendors yet/)).toBeInTheDocument();
});
