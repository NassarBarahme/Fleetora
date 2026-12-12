export type UserRole =
  | 'PLATFORM_ADMIN'
  | 'COMPANY_ADMIN'
  | 'MERCHANT'
  | 'OPERATIONS'
  | 'WAREHOUSE'
  | 'DRIVER'
  | 'ACCOUNTANT';

export interface TokenPayload {
  sub: string;
  email: string;
  role: UserRole;
  orgId: string;
  sessionVersion?: number;
  companyVersion?: number;
  companyStatus?: 'PENDING' | 'ACTIVE' | 'REJECTED';
  /** OD-242: set by the access-token strategy from the stored user, never from the token. */
  mustChangePassword?: true;
}
