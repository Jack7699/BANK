import {
  AlertCircle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Bell,
  CheckCircle2,
  CreditCard,
  Eye,
  EyeOff,
  FileText,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  Receipt,
  Search,
  Send,
  ShieldAlert,
  Snowflake,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  apiFetch,
  formatDateTime,
  formatShortDate,
  formatTransactionType,
  formatUsd,
  newIdempotencyKey,
} from '../lib/api';
import type {
  AuthUser,
  BankBill,
  BankTransaction,
  CustomerDashboardPayload,
  TransferRecipient,
} from '../types/banking';
import { PayModal } from './PayModal';
import { ReceiptModal } from './ReceiptModal';

interface CustomerDashboardProps {
  authUser: AuthUser;
  onLogout: () => void;
}

type CustomerSection = 'overview' | 'transfers' | 'bills' | 'transactions' | 'card' | 'notifications';

export function CustomerDashboard({ authUser, onLogout }: CustomerDashboardProps) {
  const [section, setSection] = useState<CustomerSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [data, setData] = useState<CustomerDashboardPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Modals & Receipts
  const [payOpen, setPayOpen] = useState(false);
  const [activeReceipt, setActiveReceipt] = useState<BankTransaction | null>(null);

  // Global Feedback Banner
  const [banner, setBanner] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);

  // Transfers State
  const [recipientQuery, setRecipientQuery] = useState('');
  const [recipients, setRecipients] = useState<TransferRecipient[]>([]);
  const [selectedRecipient, setSelectedRecipient] = useState<TransferRecipient | null>(null);
  const [manualAccountNumber, setManualAccountNumber] = useState('');
  const [transferAmount, setTransferAmount] = useState('');
  const [transferDescription, setTransferDescription] = useState('');
  const [transferIdempotency, setTransferIdempotency] = useState(() => newIdempotencyKey());
  const [transferSubmitting, setTransferSubmitting] = useState(false);

  // Bills State
  const [payingBillId, setPayingBillId] = useState<string | null>(null);

  // Transactions Filter
  const [txSearch, setTxSearch] = useState('');
  const [txTypeFilter, setTxTypeFilter] = useState<'all' | 'debit' | 'credit' | 'rejected'>('all');

  // Virtual Card Controls
  const [revealCard, setRevealCard] = useState(false);
  const [limitInput, setLimitInput] = useState('');
  const [cardSaving, setCardSaving] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      const payload = await apiFetch<CustomerDashboardPayload>('/api/customer/dashboard');
      setData(payload);
      if (payload.card) {
        setLimitInput(String((payload.card.monthly_limit_cents / 100).toFixed(0)));
      }
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load account dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  useEffect(() => {
    if (section !== 'transfers') {
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      apiFetch<{ recipients: TransferRecipient[] }>(
        `/api/customer/recipients?q=${encodeURIComponent(recipientQuery)}`,
      )
        .then((res) => {
          if (active) {
            setRecipients(res.recipients);
          }
        })
        .catch(() => {
          // Ignore search errors quietly
        });
    }, 150);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [section, recipientQuery]);

  const unreadCount = useMemo(
    () => (data?.notifications ?? []).filter((n) => n.is_read === 0).length,
    [data?.notifications],
  );

  const unpaidBills = useMemo(
    () => (data?.bills ?? []).filter((b) => b.status === 'unpaid'),
    [data?.bills],
  );

  const settledBills = useMemo(
    () => (data?.bills ?? []).filter((b) => b.status !== 'unpaid'),
    [data?.bills],
  );

  const filteredTransactions = useMemo(() => {
    const list = data?.transactions ?? [];
    const q = txSearch.trim().toLowerCase();
    return list.filter((tx) => {
      if (txTypeFilter === 'rejected' && tx.status !== 'rejected') return false;
      if (txTypeFilter === 'debit' && (tx.direction !== 'debit' || tx.status !== 'completed')) return false;
      if (txTypeFilter === 'credit' && (tx.direction !== 'credit' || tx.status !== 'completed')) return false;
      if (!q) return true;
      return (
        tx.description.toLowerCase().includes(q) ||
        tx.reference_code.toLowerCase().includes(q) ||
        tx.counterparty_name.toLowerCase().includes(q) ||
        tx.counterparty_account_number.toLowerCase().includes(q)
      );
    });
  }, [data?.transactions, txSearch, txTypeFilter]);

  const handleTransfer = async (e: FormEvent) => {
    e.preventDefault();
    const targetAcc = selectedRecipient?.account_number || manualAccountNumber.trim();
    if (!targetAcc) {
      setBanner({ kind: 'error', text: 'Select a recipient or enter a recipient account number.' });
      return;
    }

    setTransferSubmitting(true);
    setBanner(null);

    try {
      const res = await apiFetch<{
        message: string;
        transaction: BankTransaction;
        balanceCents: number;
      }>('/api/customer/transfer', {
        method: 'POST',
        body: JSON.stringify({
          recipientAccountNumber: targetAcc,
          amount: transferAmount,
          description: transferDescription || 'Account transfer',
          idempotencyKey: transferIdempotency,
        }),
      });
      setBanner({
        kind: 'success',
        text: `Transfer of ${formatUsd(res.transaction.amount_cents)} sent to ${res.transaction.counterparty_name}.`,
      });
      setTransferAmount('');
      setTransferDescription('');
      setSelectedRecipient(null);
      setManualAccountNumber('');
      setTransferIdempotency(newIdempotencyKey());
      await loadDashboard();
      setActiveReceipt(res.transaction);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Transfer could not be completed.',
      });
      setTransferIdempotency(newIdempotencyKey());
    } finally {
      setTransferSubmitting(false);
    }
  };

  const handlePayBill = async (bill: BankBill) => {
    setPayingBillId(bill.id);
    setBanner(null);
    try {
      const res = await apiFetch<{
        message: string;
        transaction: BankTransaction;
      }>(`/api/customer/bills/${encodeURIComponent(bill.id)}/pay`, {
        method: 'POST',
        body: JSON.stringify({ idempotencyKey: newIdempotencyKey() }),
      });
      setBanner({
        kind: 'success',
        text: `Bill "${bill.title}" (${formatUsd(bill.amount_cents)}) paid successfully.`,
      });
      await loadDashboard();
      setActiveReceipt(res.transaction);
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Unable to pay bill.',
      });
    } finally {
      setPayingBillId(null);
    }
  };

  const handleToggleCardFreeze = async () => {
    if (!data?.card) return;
    setCardSaving(true);
    try {
      const nextStatus = data.card.status === 'active' ? 'frozen' : 'active';
      await apiFetch('/api/customer/card/status', {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      });
      await loadDashboard();
      setBanner({
        kind: 'success',
        text: `Virtual debit card ${nextStatus === 'frozen' ? 'frozen' : 'unfrozen'}.`,
      });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not update card status.',
      });
    } finally {
      setCardSaving(false);
    }
  };

  const handleSaveCardLimit = async (e: FormEvent) => {
    e.preventDefault();
    setCardSaving(true);
    try {
      await apiFetch('/api/customer/card/limit', {
        method: 'PATCH',
        body: JSON.stringify({ monthlyLimitUsd: limitInput }),
      });
      await loadDashboard();
      setBanner({ kind: 'success', text: 'Virtual card monthly limit updated.' });
    } catch (err) {
      setBanner({
        kind: 'error',
        text: err instanceof Error ? err.message : 'Could not update monthly limit.',
      });
    } finally {
      setCardSaving(false);
    }
  };

  const markNotificationsRead = async (notificationId?: string) => {
    try {
      await apiFetch('/api/customer/notifications/read', {
        method: 'POST',
        body: JSON.stringify(notificationId ? { notificationId } : {}),
      });
      await loadDashboard();
    } catch {
      // Ignore quietly
    }
  };

  const openBillReceipt = (bill: BankBill) => {
    if (!bill.paid_transaction_id || !data) return;
    const match = data.transactions.find((t) => t.id === bill.paid_transaction_id);
    if (match) {
      setActiveReceipt(match);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-sm font-medium text-slate-700">Loading your Norden Bank account...</p>
        </div>
      </div>
    );
  }

  if (loadError || !data) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-red-200 bg-white p-8 text-center space-y-4">
          <p className="text-sm font-semibold text-red-700">{loadError || 'Account load failed.'}</p>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-lg bg-[#0A1628] px-4 py-2 text-xs font-medium text-white"
          >
            Return to Sign In
          </button>
        </div>
      </div>
    );
  }

  const isSuspended = data.user.status === 'suspended' || data.account.status === 'suspended';

  const navItems: Array<{ id: CustomerSection; label: string; icon: typeof LayoutDashboard; count?: number }> = [
    { id: 'overview', label: 'Overview', icon: LayoutDashboard },
    { id: 'transfers', label: 'Transfers', icon: ArrowLeftRight },
    { id: 'bills', label: 'Bills', icon: FileText, count: unpaidBills.length },
    { id: 'transactions', label: 'Transactions', icon: Receipt },
    { id: 'card', label: 'Virtual Card', icon: CreditCard },
    { id: 'notifications', label: 'Notifications', icon: Bell, count: unreadCount },
  ];

  const selectSection = (next: CustomerSection) => {
    setSection(next);
    setMobileMenuOpen(false);
    setBanner(null);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-64 shrink-0 flex-col justify-between border-r border-slate-200 bg-[#0A1628] text-white">
        <div>
          <div className="flex items-center gap-2.5 border-b border-white/10 px-6 py-5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-blue-600 text-white">
              <Landmark className="h-4 w-4" />
            </span>
            <span className="text-sm font-bold tracking-tight">NORDEN BANK</span>
          </div>

          <div className="px-4 py-5">
            <p className="px-3 text-xs font-medium text-slate-400">Personal Account</p>
            <nav className="mt-2 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = section === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectSection(item.id)}
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white/12 text-white'
                        : 'text-slate-300 hover:bg-white/6 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Icon className="h-4 w-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {typeof item.count === 'number' && item.count > 0 && (
                      <span className="font-mono text-xs text-blue-300 tabular-nums">
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>
        </div>

        <div className="border-t border-white/10 p-5 space-y-3">
          <div>
            <p className="truncate text-sm font-medium text-white">{data.user.full_name}</p>
            <p className="truncate font-mono text-xs text-slate-400 tabular-nums">
              {data.account.account_number}
            </p>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Simulated Virtual Funds · No real money transfers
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
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative z-50 flex w-64 flex-col justify-between bg-[#0A1628] text-white p-5">
            <div>
              <div className="flex items-center justify-between pb-4 border-b border-white/10">
                <span className="text-sm font-bold tracking-tight">NORDEN BANK</span>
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
                      className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-sm font-medium ${
                        section === item.id ? 'bg-white/15 text-white' : 'text-slate-300'
                      }`}
                    >
                      <span className="flex items-center gap-2.5">
                        <Icon className="h-4 w-4" />
                        <span>{item.label}</span>
                      </span>
                      {typeof item.count === 'number' && item.count > 0 && (
                        <span className="font-mono text-xs text-blue-300">{item.count}</span>
                      )}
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
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3.5">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                className="rounded-lg border border-slate-200 p-2 text-slate-600 lg:hidden"
                aria-label="Open menu"
              >
                <Menu className="h-4 w-4" />
              </button>
              <div className="min-w-0">
                <p className="text-xs text-slate-500 truncate">
                  Norden Bank / {navItems.find((n) => n.id === section)?.label} · Simulated USD
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => selectSection('notifications')}
                className="relative rounded-lg border border-slate-200 bg-white p-2 text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
                aria-label="Notifications"
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-600 px-1 font-mono text-[10px] font-semibold text-white">
                    {unreadCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setPayOpen(true)}
                disabled={isSuspended}
                className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                PAY
              </button>
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 space-y-6 px-6 py-7">
          {isSuspended && (
            <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
              <div>
                <p className="font-semibold">Account Suspended</p>
                <p className="mt-0.5 text-xs text-red-700">
                  Your Norden Bank account has been suspended by an administrator. Outgoing payments,
                  transfers, and bill settlements are temporarily disabled.
                </p>
              </div>
            </div>
          )}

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
                aria-label="Dismiss notification"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {section === 'overview' && (
            <>
              {/* Hero Balance & Virtual Card Split */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                <section className="lg:col-span-7 flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 md:p-7">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        {data.user.full_name} · {data.account.account_number}
                      </span>
                      <span
                        className={`font-medium ${
                          isSuspended ? 'text-red-700' : 'text-emerald-700'
                        }`}
                      >
                        {isSuspended ? 'Suspended' : 'Active Account'}
                      </span>
                    </div>

                    <div className="mt-5">
                      <p className="text-xs font-medium text-slate-500">
                        Current Virtual Balance (USD)
                      </p>
                      <p className="mt-1 font-mono text-4xl font-semibold tracking-tight text-[#0A1628] tabular-nums">
                        {formatUsd(data.account.balance_cents)}
                      </p>
                      <p className="mt-2 text-xs text-slate-500">
                        Available balance:{' '}
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {formatUsd(data.account.available_balance_cents)}
                        </span>
                        <span className="mx-2 text-slate-300">|</span>
                        IBAN:{' '}
                        <span className="font-mono text-slate-700 tabular-nums">
                          {data.account.iban}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-5">
                    <button
                      type="button"
                      onClick={() => setPayOpen(true)}
                      disabled={isSuspended}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50"
                    >
                      <CreditCard className="h-4 w-4" />
                      <span>PAY</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => selectSection('transfers')}
                      disabled={isSuspended}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>Transfer Money</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => selectSection('bills')}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>Pending Bills ({unpaidBills.length})</span>
                    </button>
                  </div>
                </section>

                {/* Virtual Debit Card Showcase */}
                <section className="lg:col-span-5 flex flex-col justify-between rounded-xl bg-gradient-to-br from-[#0A1628] via-[#102544] to-[#1A3A6E] p-6 text-white">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold tracking-wider text-blue-200">
                      NORDEN BANK · VIRTUAL DEBIT
                    </span>
                    <span className="text-xs font-medium text-slate-200">
                      {data.card?.status === 'frozen' ? 'Frozen' : 'Active'}
                    </span>
                  </div>

                  <div className="my-6">
                    <p className="font-mono text-lg md:text-xl font-medium tracking-widest tabular-nums">
                      {data.card
                        ? revealCard
                          ? data.card.full_number_formatted
                          : data.card.card_number_masked
                        : '4532 •••• •••• ••••'}
                    </p>
                  </div>

                  <div className="flex items-end justify-between gap-4 border-t border-white/10 pt-4 text-xs">
                    <div>
                      <p className="text-slate-400">Cardholder</p>
                      <p className="mt-0.5 font-medium tracking-wide">
                        {data.card?.card_holder || data.user.full_name.toUpperCase()}
                      </p>
                    </div>
                    <div className="flex items-center gap-5">
                      <div>
                        <p className="text-slate-400">Expires</p>
                        <p className="mt-0.5 font-mono tabular-nums">
                          {data.card ? `${data.card.expiry_month}/${data.card.expiry_year}` : '--/--'}
                        </p>
                      </div>
                      <div>
                        <p className="text-slate-400">CVV</p>
                        <p className="mt-0.5 font-mono tabular-nums">
                          {data.card ? (revealCard ? data.card.cvv_code : data.card.cvv_masked) : '•••'}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRevealCard((v) => !v)}
                      className="rounded-md border border-white/20 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-white/10"
                    >
                      {revealCard ? 'Hide' : 'Reveal'}
                    </button>
                  </div>
                </section>
              </div>

              {/* Income & Spending Statistics Strip */}
              <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 rounded-xl border border-slate-200 bg-white divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
                <div className="p-5">
                  <p className="text-xs text-slate-500">Total Income & Credits</p>
                  <p className="mt-1.5 font-mono text-xl font-semibold text-emerald-700 tabular-nums">
                    +{formatUsd(data.stats.total_income_cents)}
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-xs text-slate-500">Total Spending & Transfers</p>
                  <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                    {formatUsd(data.stats.total_spending_cents)}
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-xs text-slate-500">Merchant Payments</p>
                  <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                    {formatUsd(data.stats.card_payments_cents)}
                  </p>
                </div>
                <div className="p-5">
                  <p className="text-xs text-slate-500">Outstanding Bills</p>
                  <p className="mt-1.5 font-mono text-xl font-semibold text-amber-700 tabular-nums">
                    {formatUsd(unpaidBills.reduce((sum, b) => sum + b.amount_cents, 0))}
                  </p>
                </div>
              </section>

              {/* Pending Bills + Recent Transactions */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <section className="lg:col-span-5 rounded-xl border border-slate-200 bg-white">
                  <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">Pending Bills</h2>
                      <p className="text-xs text-slate-500">
                        {unpaidBills.length} awaiting payment
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => selectSection('bills')}
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      All Bills
                    </button>
                  </div>

                  {unpaidBills.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      No unpaid bills on your account.
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {unpaidBills.slice(0, 4).map((bill) => (
                        <li key={bill.id} className="flex items-center justify-between gap-4 px-5 py-3.5">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-slate-900">{bill.title}</p>
                            <p className="text-xs text-slate-500">
                              Due {formatShortDate(bill.due_date)}
                            </p>
                          </div>
                          <div className="flex items-center gap-3 shrink-0">
                            <span className="font-mono text-sm font-semibold text-slate-900 tabular-nums">
                              {formatUsd(bill.amount_cents)}
                            </span>
                            <button
                              type="button"
                              disabled={payingBillId === bill.id || isSuspended}
                              onClick={() => handlePayBill(bill)}
                              className="rounded-lg bg-[#0A1628] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#13294B] disabled:opacity-50"
                            >
                              {payingBillId === bill.id ? '...' : 'Pay'}
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="lg:col-span-7 rounded-xl border border-slate-200 bg-white">
                  <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">Recent Transactions</h2>
                      <p className="text-xs text-slate-500">
                        Click any row to open its transaction receipt
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => selectSection('transactions')}
                      className="text-xs font-medium text-blue-700 hover:underline"
                    >
                      View Ledger
                    </button>
                  </div>

                  {data.transactions.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      No transactions yet. Use PAY or Transfer Money to get started.
                    </div>
                  ) : (
                    <ul className="divide-y divide-slate-100">
                      {data.transactions.slice(0, 6).map((tx) => {
                        const isCredit = tx.direction === 'credit';
                        const isRejected = tx.status === 'rejected';
                        return (
                          <li key={tx.id}>
                            <button
                              type="button"
                              onClick={() => setActiveReceipt(tx)}
                              className="flex w-full items-center justify-between gap-4 px-5 py-3 text-left transition-colors hover:bg-slate-50"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span
                                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                                    isRejected
                                      ? 'border-red-200 bg-red-50 text-red-600'
                                      : isCredit
                                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                                        : 'border-slate-200 bg-slate-50 text-slate-700'
                                  }`}
                                >
                                  {isCredit ? (
                                    <ArrowDownLeft className="h-4 w-4" />
                                  ) : (
                                    <ArrowUpRight className="h-4 w-4" />
                                  )}
                                </span>
                                <div className="min-w-0">
                                  <p className="truncate text-sm font-medium text-slate-900">
                                    {tx.description}
                                  </p>
                                  <p className="text-xs text-slate-500">
                                    {formatTransactionType(tx.type)} · {formatDateTime(tx.created_at)}
                                    {isRejected && ' · Rejected'}
                                  </p>
                                </div>
                              </div>
                              <span
                                className={`font-mono text-sm font-semibold tabular-nums shrink-0 ${
                                  isRejected
                                    ? 'text-red-700 line-through'
                                    : isCredit
                                      ? 'text-emerald-700'
                                      : 'text-slate-900'
                                }`}
                              >
                                {isCredit ? '+' : tx.direction === 'debit' ? '−' : ''}
                                {formatUsd(tx.amount_cents)}
                              </span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              </div>
            </>
          )}

          {section === 'transfers' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <section className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-6">
                <h2 className="text-base font-semibold text-slate-900">
                  Find Recipient
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Search registered Norden Bank customers by full name or account number.
                </p>

                <div className="relative mt-4">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="search"
                    value={recipientQuery}
                    onChange={(e) => setRecipientQuery(e.target.value)}
                    placeholder="Search name or NB-XXXX-XXXX-XX"
                    className="w-full rounded-lg border border-slate-200 bg-white pl-10 pr-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                  />
                </div>

                <div className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
                  {recipients.length === 0 ? (
                    <p className="py-6 text-center text-xs text-slate-500">
                      No matching registered recipients found.
                    </p>
                  ) : (
                    recipients.map((r) => {
                      const active = selectedRecipient?.account_number === r.account_number;
                      return (
                        <button
                          key={r.account_id}
                          type="button"
                          onClick={() => {
                            setSelectedRecipient(r);
                            setManualAccountNumber(r.account_number);
                          }}
                          className={`flex w-full items-center justify-between gap-3 py-3 px-2 text-left transition-colors rounded-lg ${
                            active ? 'bg-blue-50' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div>
                            <p className="text-sm font-medium text-slate-900">{r.full_name}</p>
                            <p className="text-xs text-slate-500">{r.country}</p>
                          </div>
                          <span className="font-mono text-xs text-slate-600 tabular-nums">
                            {r.account_number}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </section>

              <section className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-6">
                <h2 className="text-base font-semibold text-slate-900">
                  Send Virtual USD Transfer
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Available balance:{' '}
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {formatUsd(data.account.available_balance_cents)}
                  </span>
                </p>

                <form onSubmit={handleTransfer} className="mt-5 space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700" htmlFor="tr-acc">
                      Recipient Account Number
                    </label>
                    <input
                      id="tr-acc"
                      type="text"
                      required
                      value={manualAccountNumber}
                      onChange={(e) => {
                        setManualAccountNumber(e.target.value);
                        setSelectedRecipient(null);
                      }}
                      placeholder="NB-XXXX-XXXX-XX"
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 outline-none focus:border-blue-600"
                    />
                    {selectedRecipient && (
                      <p className="mt-1 text-xs text-blue-700">
                        Recipient: {selectedRecipient.full_name} ({selectedRecipient.country})
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700" htmlFor="tr-amt">
                      Amount (USD)
                    </label>
                    <input
                      id="tr-amt"
                      type="number"
                      step="0.01"
                      min="0.01"
                      required
                      value={transferAmount}
                      onChange={(e) => setTransferAmount(e.target.value)}
                      placeholder="0.00"
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums outline-none focus:border-blue-600"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-slate-700" htmlFor="tr-desc">
                      Transfer Description
                    </label>
                    <input
                      id="tr-desc"
                      type="text"
                      required
                      value={transferDescription}
                      onChange={(e) => setTransferDescription(e.target.value)}
                      placeholder="Rent split, Dinner reimbursement, Invoice #42"
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none focus:border-blue-600"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={transferSubmitting || isSuspended}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" />
                    <span>{transferSubmitting ? 'Sending...' : 'Confirm Transfer'}</span>
                  </button>
                </form>
              </section>
            </div>
          )}

          {section === 'bills' && (
            <div className="space-y-6">
              <section className="rounded-xl border border-slate-200 bg-white">
                <div className="border-b border-slate-200 px-6 py-4">
                  <h2 className="text-base font-semibold text-slate-900">Outstanding Bills</h2>
                  <p className="text-xs text-slate-500">
                    Bills issued by Norden Bank administration awaiting payment
                  </p>
                </div>

                {unpaidBills.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    You have no unpaid bills at this time.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                        <tr>
                          <th className="px-6 py-3">Bill</th>
                          <th className="px-6 py-3">Due Date</th>
                          <th className="px-6 py-3 text-right">Amount</th>
                          <th className="px-6 py-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {unpaidBills.map((bill) => (
                          <tr key={bill.id} className="hover:bg-slate-50/70">
                            <td className="px-6 py-3.5">
                              <p className="font-medium text-slate-900">{bill.title}</p>
                              <p className="text-xs text-slate-500">{bill.description}</p>
                            </td>
                            <td className="px-6 py-3.5 text-xs text-slate-600 tabular-nums">
                              {formatShortDate(bill.due_date)}
                            </td>
                            <td className="px-6 py-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                              {formatUsd(bill.amount_cents)}
                            </td>
                            <td className="px-6 py-3.5 text-right">
                              <button
                                type="button"
                                disabled={payingBillId === bill.id || isSuspended}
                                onClick={() => handlePayBill(bill)}
                                className="rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] disabled:opacity-50"
                              >
                                {payingBillId === bill.id ? 'Paying...' : 'Pay Bill'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <section className="rounded-xl border border-slate-200 bg-white">
                <div className="border-b border-slate-200 px-6 py-4">
                  <h2 className="text-base font-semibold text-slate-900">Paid & Settled Bills</h2>
                  <p className="text-xs text-slate-500">Historical bills and payment receipts</p>
                </div>

                {settledBills.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    No settled or cancelled bills yet.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                        <tr>
                          <th className="px-6 py-3">Bill</th>
                          <th className="px-6 py-3">Status</th>
                          <th className="px-6 py-3">Settled Date</th>
                          <th className="px-6 py-3 text-right">Amount</th>
                          <th className="px-6 py-3 text-right">Receipt</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {settledBills.map((bill) => (
                          <tr key={bill.id} className="hover:bg-slate-50/70">
                            <td className="px-6 py-3.5">
                              <p className="font-medium text-slate-900">{bill.title}</p>
                              <p className="text-xs text-slate-500">{bill.description}</p>
                            </td>
                            <td className="px-6 py-3.5 text-xs font-medium">
                              <span
                                className={
                                  bill.status === 'paid' ? 'text-emerald-700' : 'text-slate-500'
                                }
                              >
                                {bill.status === 'paid' ? 'Paid' : 'Cancelled'}
                              </span>
                            </td>
                            <td className="px-6 py-3.5 text-xs text-slate-600 tabular-nums">
                              {bill.paid_at ? formatDateTime(bill.paid_at) : '—'}
                            </td>
                            <td className="px-6 py-3.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                              {formatUsd(bill.amount_cents)}
                            </td>
                            <td className="px-6 py-3.5 text-right">
                              {bill.paid_transaction_id ? (
                                <button
                                  type="button"
                                  onClick={() => openBillReceipt(bill)}
                                  className="text-xs font-medium text-blue-700 hover:underline"
                                >
                                  View Receipt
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
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-slate-200 px-6 py-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Transaction Ledger</h2>
                  <p className="text-xs text-slate-500">
                    Select any row to inspect or print its official simulation receipt
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="search"
                      value={txSearch}
                      onChange={(e) => setTxSearch(e.target.value)}
                      placeholder="Search description or ref..."
                      className="rounded-lg border border-slate-200 bg-white pl-8 pr-3 py-1.5 text-xs text-slate-900 outline-none focus:border-blue-600"
                    />
                  </div>
                  <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                    {(['all', 'credit', 'debit', 'rejected'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setTxTypeFilter(f)}
                        className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                          txTypeFilter === f
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {filteredTransactions.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No transactions match the current filter.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
                      <tr>
                        <th className="px-6 py-3">Date & Reference</th>
                        <th className="px-6 py-3">Description</th>
                        <th className="px-6 py-3">Type</th>
                        <th className="px-6 py-3">Status</th>
                        <th className="px-6 py-3 text-right">Amount</th>
                        <th className="px-6 py-3 text-right">Balance After</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredTransactions.map((tx) => {
                        const isCredit = tx.direction === 'credit';
                        const isRejected = tx.status === 'rejected';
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
                            <td className="px-6 py-3">
                              <p className="font-medium text-slate-900">{tx.description}</p>
                              {tx.counterparty_name && (
                                <p className="text-xs text-slate-500">{tx.counterparty_name}</p>
                              )}
                            </td>
                            <td className="px-6 py-3 text-xs text-slate-600">
                              {formatTransactionType(tx.type)}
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

          {section === 'card' && data.card && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <section className="lg:col-span-6 rounded-xl bg-gradient-to-br from-[#0A1628] via-[#102544] to-[#1A3A6E] p-7 text-white flex flex-col justify-between min-h-[240px]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold tracking-wider text-blue-200">
                    NORDEN BANK · VIRTUAL DEBIT CARD
                  </span>
                  <span className="text-xs font-medium text-slate-200">
                    {data.card.status === 'frozen' ? 'Frozen' : 'Active'}
                  </span>
                </div>

                <div className="my-8">
                  <p className="font-mono text-2xl font-medium tracking-widest tabular-nums">
                    {revealCard ? data.card.full_number_formatted : data.card.card_number_masked}
                  </p>
                </div>

                <div className="flex items-end justify-between border-t border-white/10 pt-4 text-xs">
                  <div>
                    <p className="text-slate-400">Cardholder</p>
                    <p className="mt-0.5 font-medium">{data.card.card_holder}</p>
                  </div>
                  <div>
                    <p className="text-slate-400">Expiry</p>
                    <p className="mt-0.5 font-mono tabular-nums">
                      {data.card.expiry_month}/{data.card.expiry_year}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">CVV</p>
                    <p className="mt-0.5 font-mono tabular-nums">
                      {revealCard ? data.card.cvv_code : data.card.cvv_masked}
                    </p>
                  </div>
                </div>
              </section>

              <section className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-6 space-y-5">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Virtual Card Controls</h2>
                  <p className="mt-1 text-xs text-slate-500">
                    Manage card visibility, security freeze state, and monthly simulated spending limit.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3 border-b border-slate-100 pb-5">
                  <button
                    type="button"
                    onClick={() => setRevealCard((v) => !v)}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {revealCard ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    <span>{revealCard ? 'Hide Card Details' : 'Reveal Card Details'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={cardSaving}
                    onClick={handleToggleCardFreeze}
                    className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-medium text-white transition-colors ${
                      data.card.status === 'active'
                        ? 'bg-[#0A1628] hover:bg-[#13294B]'
                        : 'bg-blue-700 hover:bg-blue-800'
                    }`}
                  >
                    <Snowflake className="h-3.5 w-3.5" />
                    <span>{data.card.status === 'active' ? 'Freeze Card' : 'Unfreeze Card'}</span>
                  </button>
                </div>

                <form onSubmit={handleSaveCardLimit} className="space-y-3">
                  <label className="block text-xs font-medium text-slate-700" htmlFor="card-limit">
                    Monthly Spend Limit (USD)
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      id="card-limit"
                      type="number"
                      min="10"
                      step="1"
                      required
                      value={limitInput}
                      onChange={(e) => setLimitInput(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 tabular-nums outline-none focus:border-blue-600"
                    />
                    <button
                      type="submit"
                      disabled={cardSaving}
                      className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] whitespace-nowrap shrink-0"
                    >
                      Save Limit
                    </button>
                  </div>
                  <p className="text-xs text-slate-500">
                    Current configured limit:{' '}
                    <span className="font-mono font-medium text-slate-900 tabular-nums">
                      {formatUsd(data.card.monthly_limit_cents)}
                    </span>
                  </p>
                </form>
              </section>
            </div>
          )}

          {section === 'notifications' && (
            <section className="rounded-xl border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
                <div>
                  <h2 className="text-base font-semibold text-slate-900">Account Notifications</h2>
                  <p className="text-xs text-slate-500">
                    {unreadCount} unread notification(s)
                  </p>
                </div>
                {unreadCount > 0 && (
                  <button
                    type="button"
                    onClick={() => markNotificationsRead()}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Mark All Read
                  </button>
                )}
              </div>

              {data.notifications.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No notifications yet.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {data.notifications.map((n) => (
                    <li
                      key={n.id}
                      className={`flex items-start justify-between gap-4 px-6 py-4 ${
                        n.is_read === 0 ? 'bg-blue-50/40' : ''
                      }`}
                    >
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-slate-900">
                          {n.title}{' '}
                          <span className="text-xs font-normal text-slate-500">
                            · {formatDateTime(n.created_at)}
                          </span>
                        </p>
                        <p className="text-xs leading-relaxed text-slate-600">{n.message}</p>
                      </div>
                      {n.is_read === 0 && (
                        <button
                          type="button"
                          onClick={() => markNotificationsRead(n.id)}
                          className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
                        >
                          Mark read
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </main>
      </div>

      <PayModal
        open={payOpen}
        availableBalanceCents={data.account.available_balance_cents}
        isSuspended={isSuspended}
        onClose={() => setPayOpen(false)}
        onSuccess={async () => {
          await loadDashboard();
        }}
        onRejected={async () => {
          await loadDashboard();
        }}
        onViewReceipt={(tx) => setActiveReceipt(tx)}
      />

      <ReceiptModal
        transaction={activeReceipt}
        accountHolder={data.user.full_name}
        accountNumber={data.account.account_number}
        onClose={() => setActiveReceipt(null)}
      />
    </div>
  );
}
