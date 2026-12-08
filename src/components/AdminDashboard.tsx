import {
  AlertCircle,
  ArrowLeftRight,
  Banknote,
  CheckCircle2,
  ClipboardList,
  Edit3,
  Eye,
  FileText,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Plus,
  Receipt,
  Search,
  ShieldCheck,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  apiFetch,
  formatDateTime,
  formatShortDate,
  formatTransactionType,
  formatUsd,
  newIdempotencyKey,
} from '../lib/api';
import type {
  AdminActivityLog,
  AdminCustomerSummary,
  AdminOverviewMetrics,
  AuthUser,
  BankBill,
  BankTransaction,
} from '../types/banking';
import { ReceiptModal } from './ReceiptModal';

interface AdminDashboardProps {
  authUser: AuthUser;
  onLogout: () => void;
}

type AdminSection = 'overview' | 'accounts' | 'money' | 'bills' | 'transactions' | 'audit';

export function AdminDashboard({ authUser, onLogout }: AdminDashboardProps) {
  const [section, setSection] = useState<AdminSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Data stores
  const [overview, setOverview] = useState<AdminOverviewMetrics | null>(null);
  const [recentActivity, setRecentActivity] = useState<BankTransaction[]>([]);
  const [customers, setCustomers] = useState<AdminCustomerSummary[]>([]);
  const [bills, setBills] = useState<BankBill[]>([]);
  const [transactions, setTransactions] = useState<BankTransaction[]>([]);
  const [auditLogs, setAuditLogs] = useState<AdminActivityLog[]>([]);
  const [loading, setLoading] = useState(true);

  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [activeReceipt, setActiveReceipt] = useState<BankTransaction | null>(null);

  // Starting balance setting
  const [startingBalanceInput, setStartingBalanceInput] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);

  // Account management state
  const [customerSearch, setCustomerSearch] = useState('');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustEmail, setNewCustEmail] = useState('');
  const [newCustPass, setNewCustPass] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustCountry, setNewCustCountry] = useState('Sweden');
  const [newCustBalance, setNewCustBalance] = useState('');
  const [creatingCust, setCreatingCust] = useState(false);

  // Edit customer modal
  const [editingCustomer, setEditingCustomer] = useState<AdminCustomerSummary | null>(null);
  const [editName, setEditName] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editCountry, setEditCountry] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Customer history modal
  const [historyModalCustomer, setHistoryModalCustomer] = useState<AdminCustomerSummary | null>(null);
  const [historyTransactions, setHistoryTransactions] = useState<BankTransaction[]>([]);
  const [historyBills, setHistoryBills] = useState<BankBill[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Money management state
  const [adjustUserId, setAdjustUserId] = useState('');
  const [adjustOp, setAdjustOp] = useState<'credit_deposit' | 'add' | 'remove' | 'manual_credit' | 'manual_debit'>('credit_deposit');
  const [adjustAmount, setAdjustAmount] = useState('');
  const [adjustDesc, setAdjustDesc] = useState('');
  const [adjustSubmitting, setAdjustSubmitting] = useState(false);

  const [adminTxFrom, setAdminTxFrom] = useState('');
  const [adminTxTo, setAdminTxTo] = useState('');
  const [adminTxAmount, setAdminTxAmount] = useState('');
  const [adminTxDesc, setAdminTxDesc] = useState('');
  const [adminTxSubmitting, setAdminTxSubmitting] = useState(false);

  // Bill management state
  const [billScope, setBillScope] = useState<'single' | 'all'>('single');
  const [billUserId, setBillUserId] = useState('');
  const [billTitle, setBillTitle] = useState('');
  const [billDesc, setBillDesc] = useState('');
  const [billAmount, setBillAmount] = useState('');
  const [billDueDate, setBillDueDate] = useState(() => {
    const d = new Date(Date.now() + 14 * 86400_000);
    return d.toISOString().slice(0, 10);
  });
  const [issuingBill, setIssuingBill] = useState(false);

  // Transaction management filters
  const [txQuery, setTxQuery] = useState('');
  const [txTypeFilter, setTxTypeFilter] = useState('all');
  const [txStatusFilter, setTxStatusFilter] = useState('all');

  const refreshAll = useCallback(async () => {
    try {
      const [ov, custRes, billRes, txRes, logRes] = await Promise.all([
        apiFetch<{ overview: AdminOverviewMetrics; recentActivity: BankTransaction[] }>('/api/admin/overview'),
        apiFetch<{ customers: AdminCustomerSummary[] }>('/api/admin/customers'),
        apiFetch<{ bills: BankBill[] }>('/api/admin/bills'),
        apiFetch<{ transactions: BankTransaction[] }>('/api/admin/transactions'),
        apiFetch<{ logs: AdminActivityLog[] }>('/api/admin/audit-logs'),
      ]);

      setOverview(ov.overview);
      setRecentActivity(ov.recentActivity);
      setStartingBalanceInput((ov.overview.default_starting_balance_cents / 100).toFixed(2));
      setCustomers(custRes.customers);
      setBills(billRes.bills);
      setTransactions(txRes.transactions);
      setAuditLogs(logRes.logs);

      if (custRes.customers.length > 0) {
        setAdjustUserId((prev) => prev || custRes.customers[0].id);
        setBillUserId((prev) => prev || custRes.customers[0].id);
        setAdminTxFrom((prev) => prev || custRes.customers[0].id);
        if (custRes.customers.length > 1) {
          setAdminTxTo((prev) => prev || custRes.customers[1].id);
        }
      }
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to load administrator data.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAll();
  }, [refreshAll]);

  const fetchFilteredTransactions = useCallback(async () => {
    try {
      const params = new URLSearchParams({
        q: txQuery,
        type: txTypeFilter,
        status: txStatusFilter,
      });
      const res = await apiFetch<{ transactions: BankTransaction[] }>(
        `/api/admin/transactions?${params.toString()}`,
      );
      setTransactions(res.transactions);
    } catch {
      // Ignore quietly
    }
  }, [txQuery, txTypeFilter, txStatusFilter]);

  useEffect(() => {
    if (section === 'transactions') {
      const timer = setTimeout(() => {
        fetchFilteredTransactions();
      }, 150);
      return () => clearTimeout(timer);
    }
  }, [section, fetchFilteredTransactions]);

  const handleSaveStartingBalance = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    setBanner(null);
    try {
      await apiFetch('/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ defaultStartingBalanceUsd: startingBalanceInput }),
      });
      setBanner({ kind: 'success', text: 'Default new-customer starting balance updated.' });
      await refreshAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not update starting balance.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateCustomer = async (e: FormEvent) => {
    e.preventDefault();
    setCreatingCust(true);
    setBanner(null);
    try {
      const res = await apiFetch<{ message: string; accountNumber: string }>('/api/admin/customers', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newCustName,
          email: newCustEmail,
          password: newCustPass,
          phone: newCustPhone,
          country: newCustCountry,
          initialBalanceUsd: newCustBalance,
        }),
      });
      setBanner({
        kind: 'success',
        text: `Created customer account ${newCustName} (${res.accountNumber}).`,
      });
      setShowCreateModal(false);
      setNewCustName('');
      setNewCustEmail('');
      setNewCustPass('');
      setNewCustPhone('');
      setNewCustBalance('');
      await refreshAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to create customer account.',
      });
    } finally {
      setCreatingCust(false);
    }
  };

  const openEditModal = (cust: AdminCustomerSummary) => {
    setEditingCustomer(cust);
    setEditName(cust.full_name);
    setEditEmail(cust.email);
    setEditPhone(cust.phone);
    setEditCountry(cust.country);
    setEditPassword('');
  };

  const handleSaveEditCustomer = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingCustomer) return;
    setSavingEdit(true);
    setBanner(null);
    try {
      await apiFetch(`/api/admin/customers/${encodeURIComponent(editingCustomer.id)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          fullName: editName,
          email: editEmail,
          phone: editPhone,
          country: editCountry,
          password: editPassword || undefined,
        }),
      });
      setBanner({ kind: 'success', text: `Updated customer profile for ${editName}.` });
      setEditingCustomer(null);
      await refreshAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to update customer.',
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleCustomerStatus = async (cust: AdminCustomerSummary) => {
    const nextStatus = cust.status === 'active' ? 'suspended' : 'active';
    setBanner(null);
    try {
      await apiFetch(`/api/admin/customers/${encodeURIComponent(cust.id)}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      setBanner({
        kind: 'success',
        text: `${cust.full_name} account ${nextStatus === 'suspended' ? 'suspended' : 'reactivated'}.`,
      });
      await refreshAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not change customer status.',
      });
    }
  };

  const openCustomerHistory = async (cust: AdminCustomerSummary) => {
    setHistoryModalCustomer(cust);
    setLoadingHistory(true);
    try {
      const res = await apiFetch<{
        transactions: BankTransaction[];
        bills: BankBill[];
      }>(`/api/admin/customers/${encodeURIComponent(cust.id)}/history`);
      setHistoryTransactions(res.transactions);
      setHistoryBills(res.bills);
    } catch {
      setHistoryTransactions([]);
      setHistoryBills([]);
    } finally {
      setLoadingHistory(false);
    }
  };

  const handleMoneyAdjust = async (e: FormEvent) => {
    e.preventDefault();
    setAdjustSubmitting(true);
    setBanner(null);
    try {
      await apiFetch('/api/admin/money/adjust', {
        method: 'POST',
        body: JSON.stringify({
          userId: adjustUserId,
          operation: adjustOp,
          amount: adjustAmount,
          description: adjustDesc,
          idempotencyKey: newIdempotencyKey(),
        }),
      });
      setBanner({ kind: 'success', text: 'Account balance adjustment executed and logged.' });
      setAdjustAmount('');
      setAdjustDesc('');
      await refreshAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Balance adjustment failed.',
      });
    } finally {
      setAdjustSubmitting(false);
    }
  };

  const handleAdminTransfer = async (e: FormEvent) => {
    e.preventDefault();
    setAdminTxSubmitting(true);
    setBanner(null);
    try {
      await apiFetch('/api/admin/money/transfer', {
        method: 'POST',
        body: JSON.stringify({
          fromUserId: adminTxFrom,
          toUserId: adminTxTo,
          amount: adminTxAmount,
          description: adminTxDesc,
          idempotencyKey: newIdempotencyKey(),
        }),
      });
      setBanner({ kind: 'success', text: 'Administrative transfer completed atomically.' });
      setAdminTxAmount('');
      setAdminTxDesc('');
      await refreshAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Administrative transfer failed.',
      });
    } finally {
      setAdminTxSubmitting(false);
    }
  };

  const handleIssueBill = async (e: FormEvent) => {
    e.preventDefault();
    setIssuingBill(true);
    setBanner(null);
    try {
      const res = await apiFetch<{ message: string }>('/api/admin/bills', {
        method: 'POST',
        body: JSON.stringify({
          scope: billScope,
          userId: billScope === 'single' ? billUserId : undefined,
          title: billTitle,
          description: billDesc,
          amount: billAmount,
          dueDate: billDueDate,
        }),
      });
      setBanner({ kind: 'success', text: res.message });
      setBillTitle('');
      setBillDesc('');
      setBillAmount('');
      await refreshAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to issue bill.',
      });
    } finally {
      setIssuingBill(false);
    }
  };

  const handleCancelBill = async (bill: BankBill) => {
    setBanner(null);
    try {
      await apiFetch(`/api/admin/bills/${encodeURIComponent(bill.id)}/cancel`, {
        method: 'PATCH',
      });
      setBanner({ kind: 'success', text: `Cancelled bill "${bill.title}".` });
      await refreshAll();
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not cancel bill.',
      });
    }
  };

  const filteredCustomers = customers.filter((c) => {
    const q = customerSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.full_name.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q) ||
      c.account_number.toLowerCase().includes(q)
    );
  });

  const navItems: Array<{ id: AdminSection; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'overview', label: 'Bank Overview', icon: LayoutDashboard },
    { id: 'accounts', label: 'Account Management', icon: Users },
    { id: 'money', label: 'Money Management', icon: Banknote },
    { id: 'bills', label: 'Bill Management', icon: FileText },
    { id: 'transactions', label: 'Transactions', icon: Receipt },
    { id: 'audit', label: 'Audit Logs', icon: ClipboardList },
  ];

  const selectSection = (next: AdminSection) => {
    setSection(next);
    setMobileMenuOpen(false);
    setBanner(null);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col justify-between bg-[#0A1628] text-white">
        <div>
          <div className="flex items-center gap-2.5 border-b border-white/10 px-6 py-5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Landmark className="h-4 w-4" />
            </span>
            <span className="text-sm font-bold tracking-tight">NORDEN ADMIN</span>
          </div>

          <div className="px-4 py-5">
            <p className="px-3 text-xs font-medium text-blue-300">Bank Control Center</p>
            <nav className="mt-2 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectSection(item.id)}
                    className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white/12 text-white'
                        : 'text-slate-300 hover:bg-white/6 hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        <div className="border-t border-white/10 p-5 space-y-3">
          <div>
            <p className="truncate text-sm font-medium text-white">{authUser.fullName}</p>
            <p className="truncate text-xs text-slate-400">{authUser.email}</p>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Simulated Bank Reserve · Full Governance Access
          </p>
          <button
            type="button"
            onClick={onLogout}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-white/10"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div className="fixed inset-0 bg-slate-950/60" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative z-50 flex w-64 flex-col justify-between bg-[#0A1628] p-5 text-white">
            <div>
              <div className="flex items-center justify-between border-b border-white/10 pb-4">
                <span className="text-sm font-bold tracking-tight">NORDEN ADMIN</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="rounded-lg p-1.5 text-slate-300 hover:bg-white/10"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <nav className="mt-4 space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectSection(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium ${
                        section === item.id ? 'bg-white/15 text-white' : 'text-slate-300'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
            <button
              type="button"
              onClick={onLogout}
              className="flex w-full items-center justify-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs font-medium text-slate-200"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Sign Out</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-6 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-lg border border-slate-200 p-2 text-slate-600 lg:hidden"
                aria-label="Open menu"
              >
                <Menu className="h-4 w-4" />
              </button>
              <p className="text-xs text-slate-500 truncate">
                Norden Bank Administration / {navItems.find((n) => n.id === section)?.label}
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setSection('accounts');
                  setShowCreateModal(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0A1628] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#13294B] whitespace-nowrap"
              >
                <UserPlus className="h-3.5 w-3.5" />
                <span>New Customer</span>
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 space-y-6 px-6 py-7">
          {banner && (
            <div
              role="status"
              className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
                banner.kind === 'success'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-800'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {banner.kind === 'success' ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
                ) : (
                  <AlertCircle className="h-4 w-4 shrink-0 text-red-700" />
                )}
                <span>{banner.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setBanner(null)}
                className="rounded p-1 hover:bg-black/5"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {loading || !overview ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500">
              Loading bank reserve metrics...
            </div>
          ) : (
            <>
              {section === 'overview' && (
                <>
                  {/* KPI Grid */}
                  <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 rounded-xl border border-slate-200 bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                    <div className="p-6">
                      <p className="text-xs text-slate-500">Total Customers</p>
                      <p className="mt-1.5 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                        {overview.total_customers}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {overview.active_customers} active · {overview.suspended_customers} suspended
                      </p>
                    </div>
                    <div className="p-6">
                      <p className="text-xs text-slate-500">Virtual Money in Circulation</p>
                      <p className="mt-1.5 font-mono text-2xl font-semibold text-[#0A1628] tabular-nums">
                        {formatUsd(overview.total_circulation_cents)}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        Simulated USD across all customer accounts
                      </p>
                    </div>
                    <div className="p-6">
                      <p className="text-xs text-slate-500">Outstanding Bills</p>
                      <p className="mt-1.5 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
                        {formatUsd(overview.outstanding_bill_cents)}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {overview.outstanding_bill_count} unpaid bill(s)
                      </p>
                    </div>
                  </section>

                  <section className="grid grid-cols-1 sm:grid-cols-3 rounded-xl border border-slate-200 bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                    <div className="p-5">
                      <p className="text-xs text-slate-500">Total Deposits & Credits</p>
                      <p className="mt-1 font-mono text-xl font-semibold text-emerald-700 tabular-nums">
                        {formatUsd(overview.total_deposits_cents)}
                      </p>
                    </div>
                    <div className="p-5">
                      <p className="text-xs text-slate-500">Total Customer Payments</p>
                      <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                        {formatUsd(overview.total_payments_cents)}
                      </p>
                    </div>
                    <div className="p-5">
                      <p className="text-xs text-slate-500">Total Transfers ({overview.total_transfer_count})</p>
                      <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                        {formatUsd(overview.total_transfers_cents)}
                      </p>
                    </div>
                  </section>

                  {/* Bank Configuration + Recent Activity */}
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                    <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                      <div className="flex items-center gap-2.5">
                        <ShieldCheck className="h-4 w-4 text-blue-700" />
                        <h2 className="text-base font-semibold text-slate-900">
                          Bank Policy Settings
                        </h2>
                      </div>
                      <p className="text-xs leading-relaxed text-slate-500">
                        Configure the automatic virtual USD starting balance credited when a new
                        customer registers an account. Set to 0.00 to start new accounts at $0.00.
                      </p>

                      <form onSubmit={handleSaveStartingBalance} className="space-y-3 pt-2">
                        <label className="block text-xs font-medium text-slate-700" htmlFor="start-bal">
                          Default Starting Balance (USD)
                        </label>
                        <div className="flex items-center gap-3">
                          <input
                            id="start-bal"
                            type="number"
                            step="0.01"
                            min="0"
                            required
                            value={startingBalanceInput}
                            onChange={(e) => setStartingBalanceInput(e.target.value)}
                            className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 tabular-nums outline-none focus:border-blue-600"
                          />
                          <button
                            type="submit"
                            disabled={savingSettings}
                            className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] whitespace-nowrap shrink-0"
                          >
                            {savingSettings ? 'Saving...' : 'Save Policy'}
                          </button>
                        </div>
                      </form>
                    </section>

                    <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white">
                      <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
                        <h2 className="text-base font-semibold text-slate-900">Recent Bank Activity</h2>
                        <button
                          type="button"
                          onClick={() => selectSection('transactions')}
                          className="text-xs font-medium text-blue-700 hover:underline"
                        >
                          All Transactions
                        </button>
                      </div>
                      <ul className="divide-y divide-slate-100">
                        {recentActivity.slice(0, 6).map((tx) => (
                          <li key={tx.id}>
                            <button
                              type="button"
                              onClick={() => setActiveReceipt(tx)}
                              className="flex w-full items-center justify-between gap-4 px-6 py-3 text-left hover:bg-slate-50"
                            >
                              <div className="min-w-0">
                                <p className="truncate text-sm font-medium text-slate-900">
                                  {tx.customer_name} · {tx.description}
                                </p>
                                <p className="text-xs text-slate-500">
                                  {formatTransactionType(tx.type)} · {formatDateTime(tx.created_at)}
                                  {tx.status === 'rejected' && ' · Rejected'}
                                </p>
                              </div>
                              <span
                                className={`font-mono text-sm font-semibold tabular-nums shrink-0 ${
                                  tx.status === 'rejected'
                                    ? 'text-red-700 line-through'
                                    : tx.direction === 'credit'
                                      ? 'text-emerald-700'
                                      : 'text-slate-900'
                                }`}
                              >
                                {tx.direction === 'credit' ? '+' : tx.direction === 'debit' ? '−' : ''}
                                {formatUsd(tx.amount_cents)}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    </section>
                  </div>
                </>
              )}

              {section === 'accounts' && (
                <section className="rounded-xl border border-slate-200 bg-white">
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Customer Accounts ({filteredCustomers.length})
                      </h2>
                      <p className="text-xs text-slate-500">
                        Create, edit, suspend, reactivate, and inspect customer balances and history
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="search"
                          value={customerSearch}
                          onChange={(e) => setCustomerSearch(e.target.value)}
                          placeholder="Search name, email, account..."
                          className="rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-2 text-xs text-slate-900 outline-none focus:border-blue-600"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => setShowCreateModal(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#1E40AF]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>Create Customer</span>
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                        <tr>
                          <th className="px-6 py-3">Customer</th>
                          <th className="px-6 py-3">Account Number</th>
                          <th className="px-6 py-3">Status</th>
                          <th className="px-6 py-3 text-right">Balance (USD)</th>
                          <th className="px-6 py-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {filteredCustomers.map((c) => (
                          <tr key={c.id} className="hover:bg-slate-50/70">
                            <td className="px-6 py-3.5">
                              <p className="font-medium text-slate-900">{c.full_name}</p>
                              <p className="text-xs text-slate-500">
                                {c.email} · {c.country}
                              </p>
                            </td>
                            <td className="px-6 py-3.5 font-mono text-xs text-slate-700 tabular-nums">
                              {c.account_number}
                            </td>
                            <td className="px-6 py-3.5 text-xs font-medium">
                              <span
                                className={
                                  c.status === 'active' ? 'text-emerald-700' : 'text-red-700'
                                }
                              >
                                {c.status === 'active' ? 'Active' : 'Suspended'}
                              </span>
                            </td>
                            <td className="px-6 py-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                              {formatUsd(c.balance_cents)}
                            </td>
                            <td className="px-6 py-3.5 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openCustomerHistory(c)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                >
                                  <Eye className="h-3 w-3" />
                                  <span>History</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditModal(c)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                                >
                                  <Edit3 className="h-3 w-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleCustomerStatus(c)}
                                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs font-medium ${
                                    c.status === 'active'
                                      ? 'border-red-200 text-red-700 hover:bg-red-50'
                                      : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                                  }`}
                                >
                                  {c.status === 'active' ? (
                                    <>
                                      <UserX className="h-3 w-3" />
                                      <span>Suspend</span>
                                    </>
                                  ) : (
                                    <>
                                      <UserCheck className="h-3 w-3" />
                                      <span>Reactivate</span>
                                    </>
                                  )}
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}

              {section === 'money' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  {/* Balance Adjustment Form */}
                  <section className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-6">
                    <h2 className="text-base font-semibold text-slate-900">
                      Customer Balance Adjustment
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      Credit deposits, add or remove money, or issue manual adjustments. Every operation creates a permanent transaction and audit log.
                    </p>

                    <form onSubmit={handleMoneyAdjust} className="mt-5 space-y-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-700" htmlFor="adj-cust">
                          Customer Account
                        </label>
                        <select
                          id="adj-cust"
                          value={adjustUserId}
                          onChange={(e) => setAdjustUserId(e.target.value)}
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                        >
                          {customers.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.full_name} ({c.account_number}) — {formatUsd(c.balance_cents)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-slate-700" htmlFor="adj-op">
                            Operation Type
                          </label>
                          <select
                            id="adj-op"
                            value={adjustOp}
                            onChange={(e) =>
                              setAdjustOp(
                                e.target.value as
                                  | 'credit_deposit'
                                  | 'add'
                                  | 'remove'
                                  | 'manual_credit'
                                  | 'manual_debit',
                              )
                            }
                            className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                          >
                            <option value="credit_deposit">Credit Deposit (+)</option>
                            <option value="add">Add Money (+)</option>
                            <option value="manual_credit">Manual Credit Adjustment (+)</option>
                            <option value="remove">Remove Money (−)</option>
                            <option value="manual_debit">Manual Debit Adjustment (−)</option>
                          </select>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-slate-700" htmlFor="adj-amt">
                            Amount (USD)
                          </label>
                          <input
                            id="adj-amt"
                            type="number"
                            step="0.01"
                            min="0.01"
                            required
                            value={adjustAmount}
                            onChange={(e) => setAdjustAmount(e.target.value)}
                            placeholder="0.00"
                            className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums outline-none focus:border-blue-600"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700" htmlFor="adj-desc">
                          Reason / Transaction Description
                        </label>
                        <input
                          id="adj-desc"
                          type="text"
                          required
                          minLength={3}
                          value={adjustDesc}
                          onChange={(e) => setAdjustDesc(e.target.value)}
                          placeholder="Wire deposit settlement, Fee reversal, Reserve correction"
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={adjustSubmitting || customers.length === 0}
                        className="w-full rounded-lg bg-[#0A1628] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#13294B] disabled:opacity-50"
                      >
                        {adjustSubmitting ? 'Processing...' : 'Execute Balance Adjustment'}
                      </button>
                    </form>
                  </section>

                  {/* Inter-Account Admin Transfer */}
                  <section className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-6">
                    <div className="flex items-center gap-2">
                      <ArrowLeftRight className="h-4 w-4 text-blue-700" />
                      <h2 className="text-base font-semibold text-slate-900">
                        Transfer Between Customer Accounts
                      </h2>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Execute an atomic administrator-initiated transfer between any two customer accounts.
                    </p>

                    <form onSubmit={handleAdminTransfer} className="mt-5 space-y-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-700" htmlFor="at-from">
                          Source Account
                        </label>
                        <select
                          id="at-from"
                          value={adminTxFrom}
                          onChange={(e) => setAdminTxFrom(e.target.value)}
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                        >
                          {customers.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.full_name} ({c.account_number}) — {formatUsd(c.balance_cents)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700" htmlFor="at-to">
                          Destination Account
                        </label>
                        <select
                          id="at-to"
                          value={adminTxTo}
                          onChange={(e) => setAdminTxTo(e.target.value)}
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                        >
                          {customers.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.full_name} ({c.account_number}) — {formatUsd(c.balance_cents)}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700" htmlFor="at-amt">
                          Transfer Amount (USD)
                        </label>
                        <input
                          id="at-amt"
                          type="number"
                          step="0.01"
                          min="0.01"
                          required
                          value={adminTxAmount}
                          onChange={(e) => setAdminTxAmount(e.target.value)}
                          placeholder="0.00"
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums outline-none focus:border-blue-600"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700" htmlFor="at-desc">
                          Transfer Reason / Description
                        </label>
                        <input
                          id="at-desc"
                          type="text"
                          required
                          minLength={3}
                          value={adminTxDesc}
                          onChange={(e) => setAdminTxDesc(e.target.value)}
                          placeholder="Settlement correction, Escrow release"
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                        />
                      </div>

                      <button
                        type="submit"
                        disabled={adminTxSubmitting || customers.length < 2}
                        className="w-full rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50"
                      >
                        {adminTxSubmitting ? 'Executing...' : 'Execute Atomic Transfer'}
                      </button>
                    </form>
                  </section>
                </div>
              )}

              {section === 'bills' && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-6">
                    <h2 className="text-base font-semibold text-slate-900">Issue New Bill</h2>
                    <p className="mt-1 text-xs text-slate-500">
                      Bill an individual customer or issue a scheduled charge to all active customers.
                    </p>

                    <form onSubmit={handleIssueBill} className="mt-5 space-y-4">
                      <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                        <button
                          type="button"
                          onClick={() => setBillScope('single')}
                          className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                            billScope === 'single'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600'
                          }`}
                        >
                          Single Customer
                        </button>
                        <button
                          type="button"
                          onClick={() => setBillScope('all')}
                          className={`flex-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                            billScope === 'all'
                              ? 'bg-white text-slate-900 shadow-xs'
                              : 'text-slate-600'
                          }`}
                        >
                          All Active Customers
                        </button>
                      </div>

                      {billScope === 'single' && (
                        <div>
                          <label className="block text-xs font-medium text-slate-700" htmlFor="bill-cust">
                            Customer
                          </label>
                          <select
                            id="bill-cust"
                            value={billUserId}
                            onChange={(e) => setBillUserId(e.target.value)}
                            className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                          >
                            {customers.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.full_name} ({c.account_number})
                              </option>
                            ))}
                          </select>
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-medium text-slate-700" htmlFor="bill-title">
                          Bill Title
                        </label>
                        <input
                          id="bill-title"
                          type="text"
                          required
                          value={billTitle}
                          onChange={(e) => setBillTitle(e.target.value)}
                          placeholder="Monthly Maintenance Fee, Utility Invoice"
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700" htmlFor="bill-desc">
                          Description
                        </label>
                        <input
                          id="bill-desc"
                          type="text"
                          required
                          value={billDesc}
                          onChange={(e) => setBillDesc(e.target.value)}
                          placeholder="Billing period details"
                          className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                        />
                      </div>

                      <div className="grid grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-medium text-slate-700" htmlFor="bill-amt">
                            Amount (USD)
                          </label>
                          <input
                            id="bill-amt"
                            type="number"
                            step="0.01"
                            min="0.01"
                            required
                            value={billAmount}
                            onChange={(e) => setBillAmount(e.target.value)}
                            placeholder="25.00"
                            className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums outline-none focus:border-blue-600"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700" htmlFor="bill-due">
                            Due Date
                          </label>
                          <input
                            id="bill-due"
                            type="date"
                            required
                            value={billDueDate}
                            onChange={(e) => setBillDueDate(e.target.value)}
                            className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                          />
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={issuingBill}
                        className="w-full rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50"
                      >
                        {issuingBill
                          ? 'Issuing...'
                          : billScope === 'all'
                            ? 'Issue Bill to All Active Customers'
                            : 'Issue Bill to Customer'}
                      </button>
                    </form>
                  </section>

                  <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white">
                    <div className="border-b border-slate-200 px-6 py-4">
                      <h2 className="text-base font-semibold text-slate-900">
                        Issued Bills ({bills.length})
                      </h2>
                      <p className="text-xs text-slate-500">
                        Track payment statuses or cancel unpaid bills
                      </p>
                    </div>

                    {bills.length === 0 ? (
                      <div className="p-8 text-center text-sm text-slate-500">
                        No bills issued yet.
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                            <tr>
                              <th className="px-5 py-3">Customer</th>
                              <th className="px-5 py-3">Bill</th>
                              <th className="px-5 py-3">Due</th>
                              <th className="px-5 py-3">Status</th>
                              <th className="px-5 py-3 text-right">Amount</th>
                              <th className="px-5 py-3 text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {bills.map((b) => (
                              <tr key={b.id} className="hover:bg-slate-50/70">
                                <td className="px-5 py-3 text-xs">
                                  <p className="font-medium text-slate-900">{b.customer_name}</p>
                                  <p className="font-mono text-slate-500">{b.account_number}</p>
                                </td>
                                <td className="px-5 py-3">
                                  <p className="font-medium text-slate-900">{b.title}</p>
                                  <p className="text-xs text-slate-500">{b.description}</p>
                                </td>
                                <td className="px-5 py-3 text-xs text-slate-600 tabular-nums">
                                  {formatShortDate(b.due_date)}
                                </td>
                                <td className="px-5 py-3 text-xs font-medium">
                                  <span
                                    className={
                                      b.status === 'paid'
                                        ? 'text-emerald-700'
                                        : b.status === 'unpaid'
                                          ? 'text-amber-700'
                                          : 'text-slate-500'
                                    }
                                  >
                                    {b.status === 'paid'
                                      ? 'Paid'
                                      : b.status === 'unpaid'
                                        ? 'Unpaid'
                                        : 'Cancelled'}
                                  </span>
                                </td>
                                <td className="px-5 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums">
                                  {formatUsd(b.amount_cents)}
                                </td>
                                <td className="px-5 py-3 text-right">
                                  {b.status === 'unpaid' ? (
                                    <button
                                      type="button"
                                      onClick={() => handleCancelBill(b)}
                                      className="rounded-md border border-red-200 px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50"
                                    >
                                      Cancel
                                    </button>
                                  ) : (
                                    <span className="text-xs text-slate-400">—</span>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </section>
                </div>
              )}

              {section === 'transactions' && (
                <section className="rounded-xl border border-slate-200 bg-white">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-900">
                        Global Transaction Ledger
                      </h2>
                      <p className="text-xs text-slate-500">
                        Monitor all completed and rejected transactions across every customer account
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="search"
                          value={txQuery}
                          onChange={(e) => setTxQuery(e.target.value)}
                          placeholder="Customer, account, ref..."
                          className="rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-600"
                        />
                      </div>
                      <select
                        value={txTypeFilter}
                        onChange={(e) => setTxTypeFilter(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 outline-none focus:border-blue-600"
                      >
                        <option value="all">All Types</option>
                        <option value="payment">Payments</option>
                        <option value="transfer_out">Transfers Out</option>
                        <option value="transfer_in">Transfers In</option>
                        <option value="bill_payment">Bill Payments</option>
                        <option value="deposit">Deposits</option>
                        <option value="admin_credit">Admin Credits</option>
                        <option value="admin_debit">Admin Debits</option>
                      </select>
                      <select
                        value={txStatusFilter}
                        onChange={(e) => setTxStatusFilter(e.target.value)}
                        className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700 outline-none focus:border-blue-600"
                      >
                        <option value="all">All Statuses</option>
                        <option value="completed">Completed</option>
                        <option value="rejected">Rejected</option>
                      </select>
                    </div>
                  </div>

                  {transactions.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">
                      No transactions match your filters.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                          <tr>
                            <th className="px-6 py-3">Date & Ref</th>
                            <th className="px-6 py-3">Customer</th>
                            <th className="px-6 py-3">Type & Description</th>
                            <th className="px-6 py-3">Status</th>
                            <th className="px-6 py-3 text-right">Amount</th>
                            <th className="px-6 py-3 text-right">Balance After</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {transactions.map((tx) => {
                            const isRejected = tx.status === 'rejected';
                            const isCredit = tx.direction === 'credit';
                            return (
                              <tr
                                key={tx.id}
                                onClick={() => setActiveReceipt(tx)}
                                className="cursor-pointer hover:bg-slate-50"
                              >
                                <td className="px-6 py-3 text-xs">
                                  <p className="text-slate-900 tabular-nums">
                                    {formatDateTime(tx.created_at)}
                                  </p>
                                  <p className="font-mono text-slate-500">{tx.reference_code}</p>
                                </td>
                                <td className="px-6 py-3 text-xs">
                                  <p className="font-medium text-slate-900">{tx.customer_name}</p>
                                  <p className="font-mono text-slate-500">{tx.account_number}</p>
                                </td>
                                <td className="px-6 py-3">
                                  <p className="font-medium text-slate-900">{tx.description}</p>
                                  <p className="text-xs text-slate-500">
                                    {formatTransactionType(tx.type)}
                                    {tx.failure_reason && ` · ${tx.failure_reason}`}
                                  </p>
                                </td>
                                <td className="px-6 py-3 text-xs font-medium">
                                  <span
                                    className={isRejected ? 'text-red-700' : 'text-emerald-700'}
                                  >
                                    {isRejected ? 'Rejected' : 'Completed'}
                                  </span>
                                </td>
                                <td
                                  className={`px-6 py-3 text-right font-mono font-semibold tabular-nums ${
                                    isRejected
                                      ? 'text-red-700 line-through'
                                      : isCredit
                                        ? 'text-emerald-700'
                                        : 'text-slate-900'
                                  }`}
                                >
                                  {isCredit ? '+' : tx.direction === 'debit' ? '−' : ''}
                                  {formatUsd(tx.amount_cents)}
                                </td>
                                <td className="px-6 py-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                                  {formatUsd(tx.balance_after_cents)}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}

              {section === 'audit' && (
                <section className="rounded-xl border border-slate-200 bg-white">
                  <div className="border-b border-slate-200 px-6 py-4">
                    <h2 className="text-base font-semibold text-slate-900">
                      Immutable Administrator Audit Log
                    </h2>
                    <p className="text-xs text-slate-500">
                      Permanent chronological record of all administrative balance adjustments, account actions, and policy changes
                    </p>
                  </div>

                  {auditLogs.length === 0 ? (
                    <div className="p-8 text-center text-sm text-slate-500">
                      No administrative actions recorded yet.
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                          <tr>
                            <th className="px-6 py-3">Timestamp</th>
                            <th className="px-6 py-3">Administrator</th>
                            <th className="px-6 py-3">Action</th>
                            <th className="px-6 py-3">Details</th>
                            <th className="px-6 py-3 text-right">Amount</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {auditLogs.map((log) => (
                            <tr key={log.id} className="hover:bg-slate-50/70">
                              <td className="px-6 py-3 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                                {formatDateTime(log.created_at)}
                              </td>
                              <td className="px-6 py-3 text-xs font-medium text-slate-900">
                                {log.admin_email}
                              </td>
                              <td className="px-6 py-3 font-mono text-xs text-slate-700">
                                {log.action_type}
                              </td>
                              <td className="px-6 py-3 text-xs text-slate-700">
                                {log.description}
                              </td>
                              <td className="px-6 py-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                                {typeof log.amount_cents === 'number'
                                  ? formatUsd(log.amount_cents)
                                  : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </main>
      </div>

      {/* Create Customer Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 className="text-base font-semibold text-slate-900">Create Customer Account</h2>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleCreateCustomer} className="space-y-4 px-6 py-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Full Name</label>
                  <input
                    type="text"
                    required
                    value={newCustName}
                    onChange={(e) => setNewCustName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Country</label>
                  <input
                    type="text"
                    required
                    value={newCustCountry}
                    onChange={(e) => setNewCustCountry(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Email</label>
                  <input
                    type="email"
                    required
                    value={newCustEmail}
                    onChange={(e) => setNewCustEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Phone</label>
                  <input
                    type="tel"
                    value={newCustPhone}
                    onChange={(e) => setNewCustPhone(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Initial Password
                  </label>
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={newCustPass}
                    onChange={(e) => setNewCustPass(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">
                    Initial Balance (USD, optional)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={newCustBalance}
                    onChange={(e) => setNewCustBalance(e.target.value)}
                    placeholder={`Default (${formatUsd(overview?.default_starting_balance_cents || 0)})`}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm tabular-nums outline-none focus:border-blue-600"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={creatingCust}
                  className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF]"
                >
                  {creatingCust ? 'Creating...' : 'Create Account'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Customer Modal */}
      {editingCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h2 className="text-base font-semibold text-slate-900">
                Edit Customer · {editingCustomer.account_number}
              </h2>
              <button
                type="button"
                onClick={() => setEditingCustomer(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveEditCustomer} className="space-y-4 px-6 py-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Full Name</label>
                  <input
                    type="text"
                    required
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Email</label>
                  <input
                    type="email"
                    required
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700">Phone</label>
                  <input
                    type="tel"
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700">Country</label>
                  <input
                    type="text"
                    value={editCountry}
                    onChange={(e) => setEditCountry(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-600"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">
                  Reset Password (leave blank to keep existing)
                </label>
                <input
                  type="password"
                  minLength={6}
                  value={editPassword}
                  onChange={(e) => setEditPassword(e.target.value)}
                  placeholder="Optional new password"
                  className="mt-1 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-600"
                />
              </div>
              <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => setEditingCustomer(null)}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-xs font-medium text-slate-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="rounded-lg bg-[#0A1628] px-4 py-2 text-xs font-medium text-white hover:bg-[#13294B]"
                >
                  {savingEdit ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Individual Customer History Modal */}
      {historyModalCustomer && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  {historyModalCustomer.full_name} · {historyModalCustomer.account_number}
                </h2>
                <p className="text-xs text-slate-500">
                  Current Balance:{' '}
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {formatUsd(historyModalCustomer.balance_cents)}
                  </span>{' '}
                  · IBAN: <span className="font-mono">{historyModalCustomer.iban}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryModalCustomer(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-6">
              {loadingHistory ? (
                <p className="text-sm text-slate-500">Loading history...</p>
              ) : (
                <>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 mb-2">
                      Transaction History ({historyTransactions.length})
                    </h3>
                    {historyTransactions.length === 0 ? (
                      <p className="text-xs text-slate-500">No transactions on record.</p>
                    ) : (
                      <div className="overflow-x-auto rounded-lg border border-slate-200">
                        <table className="w-full text-left text-xs">
                          <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                            <tr>
                              <th className="px-4 py-2.5">Date</th>
                              <th className="px-4 py-2.5">Description</th>
                              <th className="px-4 py-2.5">Status</th>
                              <th className="px-4 py-2.5 text-right">Amount</th>
                              <th className="px-4 py-2.5 text-right">Balance After</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {historyTransactions.map((tx) => (
                              <tr
                                key={tx.id}
                                onClick={() => setActiveReceipt(tx)}
                                className="cursor-pointer hover:bg-slate-50"
                              >
                                <td className="px-4 py-2.5 text-slate-600 tabular-nums">
                                  {formatDateTime(tx.created_at)}
                                </td>
                                <td className="px-4 py-2.5 font-medium text-slate-900">
                                  {tx.description}
                                </td>
                                <td className="px-4 py-2.5">
                                  <span
                                    className={
                                      tx.status === 'rejected'
                                        ? 'text-red-700 font-medium'
                                        : 'text-emerald-700 font-medium'
                                    }
                                  >
                                    {tx.status === 'rejected' ? 'Rejected' : 'Completed'}
                                  </span>
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono font-semibold tabular-nums">
                                  {tx.direction === 'credit' ? '+' : tx.direction === 'debit' ? '−' : ''}
                                  {formatUsd(tx.amount_cents)}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono text-slate-600 tabular-nums">
                                  {formatUsd(tx.balance_after_cents)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  <div>
                    <h3 className="text-sm font-semibold text-slate-900 mb-2">
                      Customer Bills ({historyBills.length})
                    </h3>
                    {historyBills.length === 0 ? (
                      <p className="text-xs text-slate-500">No bills issued to this customer.</p>
                    ) : (
                      <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                        {historyBills.map((b) => (
                          <li key={b.id} className="flex items-center justify-between px-4 py-2.5 text-xs">
                            <div>
                              <span className="font-medium text-slate-900">{b.title}</span>
                              <span className="ml-2 text-slate-500">
                                Due {formatShortDate(b.due_date)}
                              </span>
                            </div>
                            <div className="flex items-center gap-3">
                              <span className="capitalize text-slate-600">{b.status}</span>
                              <span className="font-mono font-semibold tabular-nums">
                                {formatUsd(b.amount_cents)}
                              </span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <ReceiptModal transaction={activeReceipt} onClose={() => setActiveReceipt(null)} />
    </div>
  );
}
