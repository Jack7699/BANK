export type UserRole = 'customer' | 'admin';
export type AccountStatus = 'active' | 'suspended';

export interface AuthUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  status: AccountStatus;
}

export interface CustomerProfile {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  country: string;
  status: AccountStatus;
  created_at: string;
}

export interface BankAccount {
  id: string;
  user_id: string;
  account_number: string;
  iban: string;
  balance_cents: number;
  available_balance_cents: number;
  currency: string;
  status: AccountStatus;
  created_at: string;
}

export interface VirtualCard {
  id: string;
  account_id: string;
  user_id: string;
  card_holder: string;
  card_number_masked: string;
  card_last4: string;
  full_number_formatted: string;
  expiry_month: string;
  expiry_year: string;
  cvv_masked: string;
  cvv_code: string;
  monthly_limit_cents: number;
  status: 'active' | 'frozen';
  created_at: string;
}

export type TransactionType =
  | 'payment'
  | 'transfer_out'
  | 'transfer_in'
  | 'bill_payment'
  | 'admin_credit'
  | 'admin_debit'
  | 'deposit';

export interface BankTransaction {
  id: string;
  reference_code: string;
  account_id: string;
  counterparty_account_id: string | null;
  counterparty_name: string;
  counterparty_account_number: string;
  type: TransactionType;
  direction: 'credit' | 'debit' | 'none';
  amount_cents: number;
  balance_after_cents: number;
  description: string;
  payment_reference: string;
  status: 'completed' | 'rejected';
  failure_reason: string;
  actor_user_id: string;
  actor_role: UserRole;
  created_at: string;
  customer_name?: string;
  customer_email?: string;
  account_number?: string;
}

export interface BankBill {
  id: string;
  account_id: string;
  user_id: string;
  title: string;
  description: string;
  amount_cents: number;
  due_date: string;
  status: 'unpaid' | 'paid' | 'cancelled';
  paid_transaction_id: string | null;
  paid_at: string | null;
  issued_by_admin_id: string;
  created_at: string;
  customer_name?: string;
  customer_email?: string;
  account_number?: string;
}

export interface BankNotification {
  id: string;
  user_id: string;
  title: string;
  message: string;
  category: 'payment' | 'transfer' | 'bill' | 'admin' | 'security';
  is_read: number;
  created_at: string;
}

export interface DashboardStats {
  total_income_cents: number;
  total_spending_cents: number;
  card_payments_cents: number;
  bill_payments_cents: number;
  transfers_sent_cents: number;
}

export interface CustomerDashboardPayload {
  user: CustomerProfile;
  account: BankAccount;
  card: VirtualCard | null;
  transactions: BankTransaction[];
  bills: BankBill[];
  notifications: BankNotification[];
  stats: DashboardStats;
}

export interface TransferRecipient {
  user_id: string;
  full_name: string;
  country: string;
  account_id: string;
  account_number: string;
}

export interface AdminCustomerSummary {
  id: string;
  email: string;
  full_name: string;
  phone: string;
  country: string;
  status: AccountStatus;
  created_at: string;
  account_id: string;
  account_number: string;
  iban: string;
  balance_cents: number;
  available_balance_cents: number;
  account_status: AccountStatus;
  transaction_count: number;
  unpaid_bill_count: number;
}

export interface AdminOverviewMetrics {
  total_customers: number;
  active_customers: number;
  suspended_customers: number;
  total_circulation_cents: number;
  total_deposits_cents: number;
  total_payments_cents: number;
  total_transfers_cents: number;
  total_transfer_count: number;
  rejected_count: number;
  outstanding_bill_count: number;
  outstanding_bill_cents: number;
  default_starting_balance_cents: number;
}

export interface AdminActivityLog {
  id: string;
  admin_user_id: string;
  admin_email: string;
  action_type: string;
  target_user_id: string | null;
  target_account_id: string | null;
  amount_cents: number | null;
  description: string;
  metadata_json: string;
  created_at: string;
}
