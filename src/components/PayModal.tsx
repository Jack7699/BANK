import { AlertCircle, CheckCircle2, CreditCard, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { ApiError, apiFetch, formatUsd, newIdempotencyKey } from '../lib/api';
import type { BankTransaction } from '../types/banking';

interface PayModalProps {
  open: boolean;
  availableBalanceCents: number;
  isSuspended: boolean;
  onClose: () => void;
  onSuccess: (tx: BankTransaction) => void;
  onRejected: () => void;
  onViewReceipt: (tx: BankTransaction) => void;
}

const PRESET_MERCHANTS = ['Netflix', 'Groceries', 'Electricity', 'Spotify', 'Cloud Hosting'];

export function PayModal({
  open,
  availableBalanceCents,
  isSuspended,
  onClose,
  onSuccess,
  onRejected,
  onViewReceipt,
}: PayModalProps) {
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [confirmedTx, setConfirmedTx] = useState<BankTransaction | null>(null);

  useEffect(() => {
    if (open) {
      setDescription('');
      setAmount('');
      setReference('');
      setError('');
      setConfirmedTx(null);
      setIdempotencyKey(newIdempotencyKey());
    }
  }, [open]);

  if (!open) {
    return null;
  }

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);

    try {
      const res = await apiFetch<{
        message: string;
        transaction: BankTransaction;
        balanceCents: number;
      }>('/api/customer/pay', {
        method: 'POST',
        body: JSON.stringify({
          description,
          amount,
          reference,
          idempotencyKey,
        }),
      });
      setConfirmedTx(res.transaction);
      onSuccess(res.transaction);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
        setIdempotencyKey(newIdempotencyKey());
        onRejected();
      } else {
        setError('Unable to complete payment right now.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pay-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0A1628] text-white">
              <CreditCard className="h-4 w-4" />
            </span>
            <div>
              <h2 id="pay-modal-title" className="text-base font-semibold text-slate-900">
                Make a Payment
              </h2>
              <p className="text-xs text-slate-500">
                Available virtual balance:{' '}
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {formatUsd(availableBalanceCents)}
                </span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close payment modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {confirmedTx ? (
          <div className="space-y-5 px-6 py-6">
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
              <div className="flex items-start gap-3">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
                <div>
                  <p className="text-sm font-semibold text-emerald-900">Payment Confirmed</p>
                  <p className="mt-1 text-xs text-emerald-800">
                    {confirmedTx.description} ·{' '}
                    <span className="font-mono font-semibold tabular-nums">
                      {formatUsd(confirmedTx.amount_cents)}
                    </span>
                  </p>
                  <p className="mt-1 font-mono text-xs text-emerald-700 tabular-nums">
                    New balance: {formatUsd(confirmedTx.balance_after_cents)}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onViewReceipt(confirmedTx);
                }}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                View Receipt
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg bg-[#0A1628] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#13294B]"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 px-6 py-5">
            {isSuspended && (
              <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-700">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>Your account is suspended. Outgoing payments are currently blocked.</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-700"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700" htmlFor="pay-description">
                Payment Description
              </label>
              <input
                id="pay-description"
                type="text"
                required
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Netflix, Groceries, Electricity"
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
              />
              <div className="mt-2 flex flex-wrap gap-1.5">
                {PRESET_MERCHANTS.map((merchant) => (
                  <button
                    key={merchant}
                    type="button"
                    onClick={() => setDescription(merchant)}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900"
                  >
                    {merchant}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700" htmlFor="pay-amount">
                Amount (USD)
              </label>
              <div className="relative mt-1.5">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 font-mono text-sm text-slate-500">
                  $
                </span>
                <input
                  id="pay-amount"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="w-full rounded-lg border border-slate-200 bg-white pl-8 pr-3.5 py-2.5 font-mono text-sm text-slate-900 tabular-nums outline-none transition-colors focus:border-blue-600"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700" htmlFor="pay-reference">
                Payment Reference (Optional)
              </label>
              <input
                id="pay-reference"
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder="INV-2026-041"
                className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
              />
            </div>

            <div className="flex items-center justify-end gap-3 border-t border-slate-100 pt-4">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting || isSuspended}
                className="rounded-lg bg-[#1D4ED8] px-5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-50 whitespace-nowrap"
              >
                {submitting ? 'Processing...' : 'CONFIRM PAYMENT'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
