import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, test, vi } from 'vitest';
import axiosInstance from '../api/axiosInstance';
import type { Vendor as VendorType } from '../api/vendors';
import Vendor from './Vendor';

vi.mock('../api/axiosInstance', () => ({
  default: { get: vi.fn(), post: vi.fn(), patch: vi.fn() },
}));
const get = vi.mocked(axiosInstance.get);
const post = vi.mocked(axiosInstance.post);
const patch = vi.mocked(axiosInstance.patch);

const vendor = (id: number, name: string, over: Partial<VendorType> = {}): VendorType => ({
  id,
  vendor_name: name,
  vendor_email: `sales@${name.toLowerCase()}.example`,
  description: 'Laptops',
  is_active: true,
  updatedAt: '2026-12-22T10:00:00.000Z',
  ...over,
});
const apiError = (status: number, message: string, errors?: object[]) => ({
  response: { status, data: { success: false, message, errors } },
});

let vendors: VendorType[];
beforeEach(() => {
  vendors = [vendor(1, 'Acme'), vendor(2, 'Oldco', { is_active: false })];
  get.mockReset().mockImplementation(async () => ({ data: { data: vendors } }));
  post.mockReset();
  patch.mockReset();
});

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
async function openAdd() {
  render(<Vendor />);
  fireEvent.click(await screen.findByText('+ Add vendor'));
}
const save = () => fireEvent.click(screen.getByText('Save'));

test('adding a vendor: trimmed, confirmed, and shown in the list', async () => {
  post.mockImplementation(async (_url, body) => {
    vendors = [...vendors, vendor(3, 'Globex')];
    return { data: { data: { ...vendor(3, 'Globex'), ...(body as object) } } };
  });
  await openAdd();
  type('Name', ' Globex ');
  type('Email', 'sales@globex.example');
  type('Description', 'Chairs');
  save();

  expect(await screen.findByText('Globex was added.')).toBeInTheDocument();
  expect(post).toHaveBeenCalledWith('/api/v1/vendors', {
    vendor_name: 'Globex',
    vendor_email: 'sales@globex.example',
    description: 'Chairs',
  });
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  expect(await screen.findByRole('heading', { name: 'Globex' })).toBeInTheDocument();
});

test('problems are shown at their field before anything is sent', async () => {
  await openAdd();
  type('Email', 'nope');
  save();
  expect(screen.getByText('Name is required')).toBeInTheDocument();
  expect(screen.getByText('Description is required')).toBeInTheDocument();
  expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(
    'Please enter a valid email address'
  );
  expect(post).not.toHaveBeenCalled();
});

test('an email already in use is shown at the email field, and what was typed stays', async () => {
  const message = 'A vendor with this email already exists';
  post.mockRejectedValueOnce(apiError(409, message, [{ field: 'vendor_email', message }]));
  await openAdd();
  type('Name', 'Copy');
  type('Email', 'SALES@acme.example');
  type('Description', 'x');
  save();
  expect(await screen.findByText(message)).toBeInTheDocument();
  expect(screen.getByLabelText('Email')).toHaveAccessibleDescription(message);
  expect(screen.getByLabelText('Name')).toHaveValue('Copy');
  expect(screen.getByText('Save')).toBeEnabled();
});

test('editing sends the version it was based on, and warns about a changed address', async () => {
  patch.mockResolvedValue({ data: { data: vendor(1, 'Acme') } });
  render(<Vendor />);
  fireEvent.click(await screen.findByLabelText('Edit Acme'));
  expect(screen.queryByText(/New RFPs will go to this address/)).not.toBeInTheDocument();
  type('Email', 'tenders@acme.example');
  expect(screen.getByText(/New RFPs will go to this address/)).toBeInTheDocument();
  save();
  expect(await screen.findByText('Acme was saved.')).toBeInTheDocument();
  expect(patch).toHaveBeenCalledWith('/api/v1/vendors/1', {
    updated_at: '2026-12-22T10:00:00.000Z',
    vendor_name: 'Acme',
    vendor_email: 'tenders@acme.example',
    description: 'Laptops',
  });
});

test('a conflict keeps the form open with the message', async () => {
  patch.mockRejectedValue(apiError(409, 'Someone else changed this vendor meanwhile'));
  render(<Vendor />);
  fireEvent.click(await screen.findByLabelText('Edit Acme'));
  save();
  expect(await screen.findByRole('alert')).toHaveTextContent('Someone else changed this vendor');
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});

test('inactive vendors are hidden until asked for; search looks at names and emails', async () => {
  render(<Vendor />);
  await screen.findByText('Acme');
  expect(screen.queryByText('Oldco')).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Show inactive (1)'));
  expect(screen.getByText('Oldco')).toBeInTheDocument();

  type('Search vendors', 'OLDCO.ex');
  expect(screen.getByText('Oldco')).toBeInTheDocument();
  expect(screen.queryByText('Acme')).not.toBeInTheDocument();
  type('Search vendors', 'zzz');
  expect(screen.getByText('No vendor matches.')).toBeInTheDocument();
});

test('deactivating and reactivating; a failure is shown and the list is loaded again', async () => {
  patch.mockResolvedValue({ data: { data: vendor(1, 'Acme') } });
  render(<Vendor />);
  fireEvent.click(await screen.findByLabelText('Deactivate Acme'));
  expect(await screen.findByText(/Acme was deactivated/)).toBeInTheDocument();
  expect(patch).toHaveBeenLastCalledWith(
    '/api/v1/vendors/1',
    expect.objectContaining({ is_active: false })
  );

  fireEvent.click(screen.getByLabelText('Show inactive (1)'));
  patch.mockRejectedValueOnce(apiError(500, 'Something went wrong'));
  fireEvent.click(screen.getByLabelText('Reactivate Oldco'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
  await waitFor(() => expect(get).toHaveBeenCalledTimes(3));
});

test('a list that fails to load can be retried; an empty one says how to start', async () => {
  get.mockRejectedValueOnce(apiError(500, 'Something went wrong'));
  vendors = [];
  render(<Vendor />);
  expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
  fireEvent.click(screen.getByText('Try again'));
  expect(await screen.findByText(/No vendors yet/)).toBeInTheDocument();
});
