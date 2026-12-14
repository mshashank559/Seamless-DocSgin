/**
 * Local role-based access control for the HR documents portal. The app is a
 * local/offline tool, so accounts are defined here instead of a cloud users
 * table. Two roles exist:
 *  - admin: full access (delete documents, Send Mail, Reports, email reports)
 *  - staff: view + create + edit documents, copy links; no destructive or
 *    reporting actions.
 * The signed-in role lives in sessionStorage next to the existing session flag
 * and is cleared on sign-out.
 */

export type UserRole = 'admin' | 'staff';

export interface AppAccount {
  email: string;
  password: string;
  role: UserRole;
  label: string;
}

export const APP_ACCOUNTS: AppAccount[] = [
  { email: 'hr@seamless-global.com', password: 'Admin@hr', role: 'admin', label: 'HR Admin' },
  { email: 'staff@seamless-global.com', password: 'Staff@123', role: 'staff', label: 'Staff' },
];

const SESSION_KEY = 'nb_hr_session';
const ROLE_KEY = 'nb_hr_role';
const EMAIL_KEY = 'nb_hr_email';

/** Returns the account matching the credentials, or null. */
export function matchAccount(email: string, password: string): AppAccount | null {
  const e = email.trim().toLowerCase();
  return APP_ACCOUNTS.find(a => a.email === e && a.password === password) ?? null;
}

/** Stores the session (role + email included) after a successful login. */
export function startSession(account: AppAccount): void {
  sessionStorage.setItem(SESSION_KEY, '1');
  sessionStorage.setItem(ROLE_KEY, account.role);
  sessionStorage.setItem(EMAIL_KEY, account.email);
}

export function clearSession(): void {
  sessionStorage.removeItem(SESSION_KEY);
  sessionStorage.removeItem(ROLE_KEY);
  sessionStorage.removeItem(EMAIL_KEY);
}

/** Role of the current session (defaults to admin for pre-existing sessions). */
export function getSessionRole(): UserRole {
  if (sessionStorage.getItem(SESSION_KEY) !== '1') return 'staff';
  const role = sessionStorage.getItem(ROLE_KEY);
  return role === 'staff' ? 'staff' : 'admin';
}

/** Email of the signed-in account ('' when unknown, e.g. pre-existing sessions). */
export function getSessionEmail(): string {
  return sessionStorage.getItem(EMAIL_KEY) ?? '';
}
