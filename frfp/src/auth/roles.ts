export type Role = 'admin' | 'buyer' | 'evaluator';

export interface User {
  id: number;
  email: string;
  name: string;
  role: Role;
}

// Which roles may open each page. The API enforces the same rules; this only decides what to
// show. Admins may open everything.
export const PAGE_ROLES: Record<string, Role[]> = {
  '/': ['buyer'],
  '/create-request': ['buyer'],
  '/analysis': ['buyer', 'evaluator'],
  // Not a start page (it needs an RFP id), so it comes last: homeFor() picks the first match.
  '/rfps': ['buyer', 'evaluator'], // the editor; evaluators see it read-only
  '/proposals': ['buyer', 'evaluator'], // reviewing a proposal's extracted values (P1.8)
};

export function canOpen(user: User, path: string): boolean {
  return user.role === 'admin' || (PAGE_ROLES[path] ?? []).includes(user.role);
}

// Where a user lands after logging in: the first page they may open.
export function homeFor(user: User): string {
  return Object.keys(PAGE_ROLES).find((path) => canOpen(user, path)) ?? '/analysis';
}
