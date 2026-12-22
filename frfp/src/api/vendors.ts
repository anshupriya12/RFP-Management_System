import axiosInstance from './axiosInstance';

// Registered vendors (P1.11). Shapes from Brfp/src/services/vendorService.js.
export interface Vendor {
  id: number;
  vendor_name: string;
  vendor_email: string;
  description: string;
  is_active: boolean;
  updatedAt: string;
}

export type VendorFields = Pick<Vendor, 'vendor_name' | 'vendor_email' | 'description'>;

const data = <T>(p: Promise<{ data: { data: T } }>) => p.then((r) => r.data.data);

export const vendorApi = {
  list: () => data<Vendor[]>(axiosInstance.get('/api/v1/vendors')),
  create: (fields: VendorFields) => data<Vendor>(axiosInstance.post('/api/v1/vendors', fields)),
  // updated_at lets the server refuse an edit made on an outdated version.
  update: (vendor: Vendor, changes: Partial<VendorFields & Pick<Vendor, 'is_active'>>) =>
    data<Vendor>(
      axiosInstance.patch(`/api/v1/vendors/${vendor.id}`, {
        updated_at: vendor.updatedAt,
        ...changes,
      })
    ),
};
