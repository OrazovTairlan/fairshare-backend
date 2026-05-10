import { Request } from 'express';

// ─── Database Models ──────────────────────────────────────────────────────────

export interface User {
  id: string;
  email: string;
  name: string;
  password_hash?: string | null;
  avatar_url?: string | null;
  google_id?: string | null;
  email_verified: boolean;
  notifications_enabled: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface Group {
  id: string;
  name: string;
  description?: string | null;
  currency: string;
  created_by: string;
  is_archived: boolean;
  created_at: Date;
  updated_at: Date;
}

export interface GroupMember {
  id: string;
  group_id: string;
  user_id: string;
  role: 'admin' | 'member';
  joined_at: Date;
}

export interface Expense {
  id: string;
  group_id: string;
  paid_by: string;
  title: string;
  amount: string; // postgres DECIMAL comes back as string
  currency: string;
  category: 'food' | 'transport' | 'accommodation' | 'utilities' | 'entertainment' | 'other';
  description?: string | null;
  expense_date: Date;
  idempotency_key?: string | null;
  created_at: Date;
  updated_at: Date;
  deleted_at?: Date | null;
}

export interface ExpenseSplit {
  id: string;
  expense_id: string;
  user_id: string;
  amount: string;
  created_at: Date;
}

export interface Settlement {
  id: string;
  group_id: string;
  from_user: string;
  to_user: string;
  amount: string;
  note?: string | null;
  created_at: Date;
  updated_at: Date;
  deleted_at?: Date | null;
}

export interface RefreshToken {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: Date;
  created_at: Date;
  revoked_at?: Date | null;
}

export interface Invitation {
  id: string;
  group_id: string;
  invited_by: string;
  email: string;
  token: string;
  status: 'pending' | 'accepted' | 'declined' | 'expired';
  expires_at: Date;
  created_at: Date;
}

export interface AuditLog {
  id: string;
  group_id?: string | null;
  user_id?: string | null;
  action: string;
  entity_type?: string | null;
  entity_id?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at: Date;
}

// ─── Service / API types ──────────────────────────────────────────────────────

export interface TokenPayload {
  userId: string;
  type: 'access' | 'refresh';
  iat?: number;
  exp?: number;
}

export interface AuthenticatedRequest extends Request {
  user: User;
}

export interface SuggestedPayment {
  from: string;           // user_id of debtor
  to: string;             // user_id of creditor
  amount: number;
  fromUser: PublicUser;
  toUser: PublicUser;
}

export interface MemberBalance {
  user_id: string;
  name: string;
  email: string;
  avatar_url?: string | null;
  balance: number; // positive = owed money; negative = owes money
}

export interface GroupBalanceResult {
  members: MemberBalance[];
  suggestedPayments: SuggestedPayment[];
  totalOwed: number;    // sum of positive balances (for display: "You are owed X total")
  totalOwing: number;   // sum of negative balances (abs value)
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  avatar_url?: string | null;
}

// Split input types
export interface EqualSplit {
  type: 'equal';
  participants: string[]; // user_ids
}

export interface ExactSplit {
  type: 'exact';
  splits: Array<{ userId: string; amount: number }>;
}

export interface PercentageSplit {
  type: 'percentage';
  splits: Array<{ userId: string; percentage: number }>;
}

export type SplitInput = EqualSplit | ExactSplit | PercentageSplit;

// ─── Queue job types ──────────────────────────────────────────────────────────

export interface EmailJobData {
  to: string;
  subject: string;
  html: string;
  text?: string;
}

export interface BalanceRecomputeJobData {
  groupId: string;
}

// ─── Error response ───────────────────────────────────────────────────────────

export interface ApiError {
  error: {
    code: string;
    message: string;
    field?: string;
  };
}

// ─── Paginated response ───────────────────────────────────────────────────────

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  totalPages: number;
}
