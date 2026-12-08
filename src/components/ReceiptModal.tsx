import { CheckCircle2, Copy, Printer, X, XCircle } from 'lucide-react';
import { useState } from 'react';
import { formatDateTime, formatTransactionType, formatUsd } from '../lib/api';
import type { BankTransaction } from '../types/banking';

interface ReceiptModalProps {
  transaction: BankTransaction | null;
  accountNumber?: string;
  accountHolder?: string;
  onClose: () => void;
}

export function ReceiptModal({
  transaction,
  accountNumber,
  accountHolder,
  onClose,
}: ReceiptModalProps) {
  const [copied, setCopied] = useState(false);

  if (!transaction) {
    return null;
  }

  const isCompleted = transaction.status === 'completed';
  const sign =
    transaction.direction === 'credit'
      ? '+'
      : transaction.direction === 'debit'
        ? '−'
        : '';

  const copyReference = async () => {
    try {
      await navigator.clipboard.writeText(transaction.reference_code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable in restricted context
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="receipt-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <p className="text-xs font-medium text-slate-500">Norden Bank · Transaction Receipt</p>
            <h2 id="receipt-title" className="text-base font-semibold text-slate-900">
              {transaction.reference_code}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-900"
            aria-label="Close receipt"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 px-6 py-5">
          <div className="border-b border-slate-100 pb-4 text-center">
            <div className="mb-2 flex items-center justify-center gap-2">
              {isCompleted ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              ) : (
                <XCircle className="h-5 w-5 text-red-600" />
              )}
              <span
                className={`text-sm font-semibold ${
                  isCompleted ? 'text-emerald-700' : 'text-red-700'
                }`}
              >
                {isCompleted ? 'Settled · Simulated USD' : 'Rejected Transaction'}
              </span>
            </div>
            <p className="font-mono text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
              {sign}
              {formatUsd(transaction.amount_cents)}
            </p>
            <p className="mt-1 text-xs text-slate-500">{formatDateTime(transaction.created_at)}</p>
          </div>

          <dl className="space-y-2.5 text-sm">
            <div className="flex items-start justify-between gap-4">
              <dt className="text-slate-500">Type</dt>
              <dd className="text-right font-medium text-slate-900">
                {formatTransactionType(transaction.type)}
              </dd>
            </div>
            <div className="flex items-start justify-between gap-4">
              <dt className="text-slate-500">Description</dt>
              <dd className="max-w-[240px] text-right font-medium text-slate-900">
                {transaction.description}
              </dd>
            </div>
            {transaction.counterparty_name && (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-slate-500">Counterparty</dt>
                <dd className="text-right font-medium text-slate-900">
                  {transaction.counterparty_name}
                  {transaction.counterparty_account_number && (
                    <span className="block font-mono text-xs text-slate-500 tabular-nums">
                      {transaction.counterparty_account_number}
                    </span>
                  )}
                </dd>
              </div>
            )}
            {(accountHolder || transaction.customer_name) && (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-slate-500">Account Holder</dt>
                <dd className="text-right font-medium text-slate-900">
                  {accountHolder || transaction.customer_name}
                  {(accountNumber || transaction.account_number) && (
                    <span className="block font-mono text-xs text-slate-500 tabular-nums">
                      {accountNumber || transaction.account_number}
                    </span>
                  )}
                </dd>
              </div>
            )}
            {transaction.payment_reference && (
              <div className="flex items-start justify-between gap-4">
                <dt className="text-slate-500">Reference</dt>
                <dd className="font-mono text-right text-xs font-medium text-slate-900">
                  {transaction.payment_reference}
                </dd>
              </div>
            )}
            <div className="flex items-start justify-between gap-4 border-t border-slate-100 pt-2.5">
              <dt className="text-slate-500">Balance After</dt>
              <dd className="font-mono text-right font-semibold text-slate-900 tabular-nums">
                {formatUsd(transaction.balance_after_cents)}
              </dd>
            </div>
            {!isCompleted && transaction.failure_reason && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                Reason: {transaction.failure_reason}
              </div>
            )}
          </dl>

          <p className="border-t border-slate-100 pt-3 text-xs text-slate-500">
            Simulated Banking Record · Virtual funds only. No real financial network transaction occurred.
          </p>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5 rounded-b-xl">
          <button
            type="button"
            onClick={copyReference}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
          >
            <Copy className="h-3.5 w-3.5" />
            {copied ? 'Copied Reference' : 'Copy Reference'}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 whitespace-nowrap shrink-0"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg bg-[#0A1628] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#13294B] whitespace-nowrap shrink-0"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
