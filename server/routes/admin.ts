import crypto from 'node:crypto';
import { Router } from 'express';
import {
  db,
  generateAccountNumber,
  generateIban,
  generateReferenceCode,
  generateVirtualCardDetails,
  getDefaultStartingBalanceCents,
  runInTransaction,
} from '../db.ts';
import {
  cleanText,
  hashPassword,
  parseUsdToCents,
  requireAdmin,
  type AuthenticatedRequest,
} from '../security.ts';

export const adminRouter = Router();

adminRouter.use(requireAdmin);

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160;
}

adminRouter.get('/overview', (_req, res) => {
  const customerTotals = db
    .prepare(`
      SELECT
        COUNT(*) AS total_customers,
        COALESCE(SUM(CASE WHEN u.status = 'active' THEN 1 ELSE 0 END), 0) AS active_customers,
        COALESCE(SUM(CASE WHEN u.status = 'suspended' THEN 1 ELSE 0 END), 0) AS suspended_customers,
        COALESCE(SUM(a.balance_cents), 0) AS total_circulation_cents
      FROM users u
      JOIN accounts a ON a.user_id = u.id
      WHERE u.role = 'customer'
    `)
    .get() as {
    total_customers: number;
    active_customers: number;
    suspended_customers: number;
    total_circulation_cents: number;
  };

  const txTotals = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'completed' AND type IN ('deposit', 'admin_credit') THEN amount_cents ELSE 0 END), 0) AS total_deposits_cents,
        COALESCE(SUM(CASE WHEN status = 'completed' AND type IN ('payment', 'bill_payment') THEN amount_cents ELSE 0 END), 0) AS total_payments_cents,
        COALESCE(SUM(CASE WHEN status = 'completed' AND type = 'transfer_out' THEN amount_cents ELSE 0 END), 0) AS total_transfers_cents,
        COUNT(CASE WHEN status = 'completed' AND type = 'transfer_out' THEN 1 END) AS total_transfer_count,
        COUNT(CASE WHEN status = 'rejected' THEN 1 END) AS rejected_count
      FROM transactions
    `)
    .get() as {
    total_deposits_cents: number;
    total_payments_cents: number;
    total_transfers_cents: number;
    total_transfer_count: number;
    rejected_count: number;
  };

  const billTotals = db
    .prepare(`
      SELECT
        COUNT(CASE WHEN status = 'unpaid' THEN 1 END) AS outstanding_bill_count,
        COALESCE(SUM(CASE WHEN status = 'unpaid' THEN amount_cents ELSE 0 END), 0) AS outstanding_bill_cents
      FROM bills
    `)
    .get() as { outstanding_bill_count: number; outstanding_bill_cents: number };

  const recentActivity = db
    .prepare(`
      SELECT t.*, u.full_name AS customer_name, u.email AS customer_email, a.account_number
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN users u ON u.id = a.user_id
      ORDER BY t.created_at DESC
      LIMIT 15
    `)
    .all();

  const recentAuditLogs = db
    .prepare('SELECT * FROM admin_activity_logs ORDER BY created_at DESC LIMIT 10')
    .all();

  res.json({
    overview: {
      ...customerTotals,
      ...txTotals,
      ...billTotals,
      default_starting_balance_cents: getDefaultStartingBalanceCents(),
    },
    recentActivity,
    recentAuditLogs,
  });
});

adminRouter.patch('/settings', (req: AuthenticatedRequest, res) => {
  const rawBalance = req.body?.defaultStartingBalanceUsd;
  let cents = 0;

  if (rawBalance === 0 || rawBalance === '0' || rawBalance === '0.00') {
    cents = 0;
  } else {
    const parsed = parseUsdToCents(rawBalance);
    if (parsed === null) {
      res.status(400).json({ error: 'Starting balance must be $0.00 or a valid positive USD amount.' });
      return;
    }
    cents = parsed;
  }

  const now = new Date().toISOString();
  runInTransaction(() => {
    db.prepare(`
      INSERT INTO bank_settings (key, value) VALUES ('default_starting_balance_cents', ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `).run(String(cents));

    db.prepare(`
      INSERT INTO admin_activity_logs (
        id, admin_user_id, admin_email, action_type, target_user_id, target_account_id,
        amount_cents, description, metadata_json, created_at
      ) VALUES (?, ?, ?, 'UPDATE_STARTING_BALANCE', NULL, NULL, ?, ?, '{}', ?)
    `).run(
      crypto.randomUUID(),
      req.auth!.userId,
      req.auth!.email,
      cents,
      `Updated default customer starting balance to $${(cents / 100).toFixed(2)}`,
      now,
    );
  });

  res.json({ defaultStartingBalanceCents: cents });
});

adminRouter.get('/customers', (req, res) => {
  const search = cleanText(req.query.q, 100);
  const like = `%${search}%`;

  const customers = db
    .prepare(`
      SELECT
        u.id, u.email, u.full_name, u.phone, u.country, u.status, u.created_at,
        a.id AS account_id, a.account_number, a.iban, a.balance_cents, a.available_balance_cents,
        a.status AS account_status,
        (SELECT COUNT(*) FROM transactions t WHERE t.account_id = a.id) AS transaction_count,
        (SELECT COUNT(*) FROM bills b WHERE b.user_id = u.id AND b.status = 'unpaid') AS unpaid_bill_count
      FROM users u
      JOIN accounts a ON a.user_id = u.id
      WHERE u.role = 'customer'
        AND (u.full_name LIKE ? OR u.email LIKE ? OR a.account_number LIKE ?)
      ORDER BY u.created_at DESC
    `)
    .all(like, like, like);

  res.json({ customers });
});

adminRouter.post('/customers', (req: AuthenticatedRequest, res) => {
  const fullName = cleanText(req.body?.fullName, 100);
  const email = cleanText(req.body?.email, 160).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const phone = cleanText(req.body?.phone, 32);
  const country = cleanText(req.body?.country, 64) || 'Sweden';

  let initialBalanceCents = getDefaultStartingBalanceCents();
  if (req.body?.initialBalanceUsd !== undefined && req.body?.initialBalanceUsd !== '') {
    if (req.body.initialBalanceUsd === 0 || req.body.initialBalanceUsd === '0' || req.body.initialBalanceUsd === '0.00') {
      initialBalanceCents = 0;
    } else {
      const parsed = parseUsdToCents(req.body.initialBalanceUsd);
      if (parsed === null) {
        res.status(400).json({ error: 'Initial balance must be $0.00 or a valid positive USD amount.' });
        return;
      }
      initialBalanceCents = parsed;
    }
  }

  if (fullName.length < 2) {
    res.status(400).json({ error: 'Customer full name must be at least 2 characters.' });
    return;
  }
  if (!isValidEmail(email)) {
    res.status(400).json({ error: 'Please provide a valid customer email address.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Initial customer password must be at least 6 characters.' });
    return;
  }

  try {
    const created = runInTransaction(() => {
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
      if (existing) {
        throw new Error('EMAIL_EXISTS');
      }

      const now = new Date().toISOString();
      const userId = crypto.randomUUID();
      const accountId = crypto.randomUUID();
      const accountNumber = generateAccountNumber();
      const iban = generateIban();
      const card = generateVirtualCardDetails(fullName);

      db.prepare(`
        INSERT INTO users (id, email, full_name, password_hash, role, phone, country, status, created_at)
        VALUES (?, ?, ?, ?, 'customer', ?, ?, 'active', ?)
      `).run(userId, email, fullName, hashPassword(password), phone, country, now);

      db.prepare(`
        INSERT INTO accounts (id, user_id, account_number, iban, balance_cents, available_balance_cents, currency, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'USD', 'active', ?)
      `).run(accountId, userId, accountNumber, iban, initialBalanceCents, initialBalanceCents, now);

      db.prepare(`
        INSERT INTO virtual_cards (
          id, account_id, user_id, card_holder, card_number_masked, card_last4,
          full_number_formatted, expiry_month, expiry_year, cvv_masked, cvv_code,
          monthly_limit_cents, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 500000, 'active', ?)
      `).run(
        crypto.randomUUID(),
        accountId,
        userId,
        card.cardHolder,
        card.cardNumberMasked,
        card.cardLast4,
        card.fullNumberFormatted,
        card.expiryMonth,
        card.expiryYear,
        card.cvvMasked,
        card.cvvCode,
        now,
      );

      if (initialBalanceCents > 0) {
        db.prepare(`
          INSERT INTO transactions (
            id, reference_code, idempotency_key, account_id, counterparty_account_id,
            counterparty_name, counterparty_account_number, type, direction, amount_cents,
            balance_after_cents, description, payment_reference, status, failure_reason,
            actor_user_id, actor_role, created_at
          ) VALUES (?, ?, ?, ?, NULL, 'Norden Bank Administration', 'NB-ADMIN', 'deposit', 'credit', ?, ?, 'Admin-issued opening deposit', 'ADMIN-OPENING', 'completed', '', ?, 'admin', ?)
        `).run(
          crypto.randomUUID(),
          generateReferenceCode('DEP'),
          `admin-open-${userId}`,
          accountId,
          initialBalanceCents,
          initialBalanceCents,
          req.auth!.userId,
          now,
        );
      }

      db.prepare(`
        INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
        VALUES (?, ?, 'Account Created', ?, 'admin', 0, ?)
      `).run(
        crypto.randomUUID(),
        userId,
        `Your Norden Bank account ${accountNumber} was opened by an administrator with $${(initialBalanceCents / 100).toFixed(2)}.`,
        now,
      );

      db.prepare(`
        INSERT INTO admin_activity_logs (
          id, admin_user_id, admin_email, action_type, target_user_id, target_account_id,
          amount_cents, description, metadata_json, created_at
        ) VALUES (?, ?, ?, 'CREATE_CUSTOMER', ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        req.auth!.userId,
        req.auth!.email,
        userId,
        accountId,
        initialBalanceCents,
        `Created customer account ${fullName} (${accountNumber})`,
        JSON.stringify({ email, country }),
        now,
      );

      return { userId, accountId, accountNumber };
    });

    res.status(201).json({ message: 'Customer account created.', ...created });
  } catch (err) {
    if (err instanceof Error && err.message === 'EMAIL_EXISTS') {
      res.status(409).json({ error: 'A user with this email already exists.' });
      return;
    }
    res.status(500).json({ error: 'Failed to create customer account.' });
  }
});

adminRouter.patch('/customers/:userId', (req: AuthenticatedRequest, res) => {
  const userId = cleanText(req.params.userId, 80);
  const fullName = cleanText(req.body?.fullName, 100);
  const email = cleanText(req.body?.email, 160).toLowerCase();
  const phone = cleanText(req.body?.phone, 32);
  const country = cleanText(req.body?.country, 64);
  const newPassword = typeof req.body?.password === 'string' ? req.body.password : '';

  if (fullName.length < 2 || !isValidEmail(email)) {
    res.status(400).json({ error: 'Valid full name and email are required.' });
    return;
  }
  if (newPassword && newPassword.length < 6) {
    res.status(400).json({ error: 'New password must be at least 6 characters.' });
    return;
  }

  try {
    runInTransaction(() => {
      const target = db
        .prepare("SELECT id, email FROM users WHERE id = ? AND role = 'customer'")
        .get(userId) as { id: string; email: string } | undefined;
      if (!target) {
        throw new Error('NOT_FOUND');
      }

      const duplicate = db
        .prepare('SELECT id FROM users WHERE email = ? AND id != ?')
        .get(email, userId);
      if (duplicate) {
        throw new Error('EMAIL_IN_USE');
      }

      if (newPassword) {
        db.prepare(`
          UPDATE users SET full_name = ?, email = ?, phone = ?, country = ?, password_hash = ? WHERE id = ?
        `).run(fullName, email, phone, country || 'Sweden', hashPassword(newPassword), userId);
      } else {
        db.prepare(`
          UPDATE users SET full_name = ?, email = ?, phone = ?, country = ? WHERE id = ?
        `).run(fullName, email, phone, country || 'Sweden', userId);
      }

      db.prepare('UPDATE virtual_cards SET card_holder = ? WHERE user_id = ?').run(
        fullName.toUpperCase(),
        userId,
      );

      db.prepare(`
        INSERT INTO admin_activity_logs (
          id, admin_user_id, admin_email, action_type, target_user_id, target_account_id,
          amount_cents, description, metadata_json, created_at
        ) VALUES (?, ?, ?, 'UPDATE_CUSTOMER', ?, NULL, NULL, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        req.auth!.userId,
        req.auth!.email,
        userId,
        `Updated customer profile for ${fullName} (${email})`,
        JSON.stringify({ passwordReset: Boolean(newPassword) }),
        new Date().toISOString(),
      );
    });

    res.json({ message: 'Customer details updated.' });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'NOT_FOUND') {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    if (code === 'EMAIL_IN_USE') {
      res.status(409).json({ error: 'That email address belongs to another user.' });
      return;
    }
    res.status(500).json({ error: 'Could not update customer profile.' });
  }
});

adminRouter.patch('/customers/:userId/status', (req: AuthenticatedRequest, res) => {
  const userId = cleanText(req.params.userId, 80);
  const nextStatus = req.body?.status === 'suspended' ? 'suspended' : 'active';

  try {
    runInTransaction(() => {
      const user = db
        .prepare("SELECT id, full_name FROM users WHERE id = ? AND role = 'customer'")
        .get(userId) as { id: string; full_name: string } | undefined;
      const account = db
        .prepare('SELECT id, account_number FROM accounts WHERE user_id = ?')
        .get(userId) as { id: string; account_number: string } | undefined;

      if (!user || !account) {
        throw new Error('NOT_FOUND');
      }

      const now = new Date().toISOString();
      db.prepare('UPDATE users SET status = ? WHERE id = ?').run(nextStatus, userId);
      db.prepare('UPDATE accounts SET status = ? WHERE id = ?').run(nextStatus, account.id);

      db.prepare(`
        INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
        VALUES (?, ?, ?, ?, 'security', 0, ?)
      `).run(
        crypto.randomUUID(),
        userId,
        nextStatus === 'suspended' ? 'Account Suspended' : 'Account Reactivated',
        nextStatus === 'suspended'
          ? `Your account ${account.account_number} has been suspended by Norden Bank administration.`
          : `Your account ${account.account_number} has been reactivated and full services are restored.`,
        now,
      );

      db.prepare(`
        INSERT INTO admin_activity_logs (
          id, admin_user_id, admin_email, action_type, target_user_id, target_account_id,
          amount_cents, description, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, '{}', ?)
      `).run(
        crypto.randomUUID(),
        req.auth!.userId,
        req.auth!.email,
        nextStatus === 'suspended' ? 'SUSPEND_ACCOUNT' : 'REACTIVATE_ACCOUNT',
        userId,
        account.id,
        `${nextStatus === 'suspended' ? 'Suspended' : 'Reactivated'} account ${account.account_number} (${user.full_name})`,
        now,
      );
    });

    res.json({ message: `Account status set to ${nextStatus}.` });
  } catch (err) {
    if (err instanceof Error && err.message === 'NOT_FOUND') {
      res.status(404).json({ error: 'Customer not found.' });
      return;
    }
    res.status(500).json({ error: 'Unable to update account status.' });
  }
});

adminRouter.get('/customers/:userId/history', (req, res) => {
  const userId = cleanText(req.params.userId, 80);

  const customer = db
    .prepare(`
      SELECT u.id, u.email, u.full_name, u.phone, u.country, u.status, u.created_at,
             a.id AS account_id, a.account_number, a.iban, a.balance_cents, a.available_balance_cents
      FROM users u
      JOIN accounts a ON a.user_id = u.id
      WHERE u.id = ? AND u.role = 'customer'
    `)
    .get(userId) as { account_id: string } | undefined;

  if (!customer) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  const transactions = db
    .prepare('SELECT * FROM transactions WHERE account_id = ? ORDER BY created_at DESC LIMIT 200')
    .all(customer.account_id);

  const bills = db
    .prepare('SELECT * FROM bills WHERE user_id = ? ORDER BY created_at DESC')
    .all(userId);

  res.json({ customer, transactions, bills });
});

adminRouter.post('/money/adjust', (req: AuthenticatedRequest, res) => {
  const userId = cleanText(req.body?.userId, 80);
  const operation = req.body?.operation as string; // 'credit_deposit' | 'add' | 'remove' | 'manual_credit' | 'manual_debit'
  const description = cleanText(req.body?.description, 160);
  const idempotencyKey = cleanText(req.body?.idempotencyKey, 96);
  const amountCents = parseUsdToCents(req.body?.amount);

  if (!userId || !amountCents) {
    res.status(400).json({ error: 'Please select a customer and enter a valid positive USD amount.' });
    return;
  }
  if (description.length < 3) {
    res.status(400).json({ error: 'Please enter a reason or description for this balance adjustment.' });
    return;
  }
  if (!idempotencyKey) {
    res.status(400).json({ error: 'Missing idempotency token.' });
    return;
  }

  const isDebit = operation === 'remove' || operation === 'manual_debit';
  const txType =
    operation === 'credit_deposit'
      ? 'deposit'
      : isDebit
        ? 'admin_debit'
        : 'admin_credit';

  try {
    const result = runInTransaction(() => {
      const existing = db
        .prepare('SELECT * FROM transactions WHERE idempotency_key = ?')
        .get(idempotencyKey) as Record<string, unknown> | undefined;
      if (existing) {
        return { transaction: existing };
      }

      const customer = db
        .prepare(`
          SELECT u.id, u.full_name, u.email, a.id AS account_id, a.account_number,
                 a.balance_cents, a.available_balance_cents
          FROM users u
          JOIN accounts a ON a.user_id = u.id
          WHERE u.id = ? AND u.role = 'customer'
        `)
        .get(userId) as
        | {
            id: string;
            full_name: string;
            email: string;
            account_id: string;
            account_number: string;
            balance_cents: number;
            available_balance_cents: number;
          }
        | undefined;

      if (!customer) {
        throw new Error('CUSTOMER_NOT_FOUND');
      }

      if (isDebit && customer.balance_cents < amountCents) {
        throw new Error('INSUFFICIENT_CUSTOMER_BALANCE');
      }

      const newBalance = isDebit
        ? customer.balance_cents - amountCents
        : customer.balance_cents + amountCents;
      const newAvail = isDebit
        ? Math.max(0, customer.available_balance_cents - amountCents)
        : customer.available_balance_cents + amountCents;

      db.prepare('UPDATE accounts SET balance_cents = ?, available_balance_cents = ? WHERE id = ?').run(
        newBalance,
        newAvail,
        customer.account_id,
      );

      const now = new Date().toISOString();
      const txId = crypto.randomUUID();
      const refCode = generateReferenceCode(isDebit ? 'ADB' : 'ACR');

      db.prepare(`
        INSERT INTO transactions (
          id, reference_code, idempotency_key, account_id, counterparty_account_id,
          counterparty_name, counterparty_account_number, type, direction, amount_cents,
          balance_after_cents, description, payment_reference, status, failure_reason,
          actor_user_id, actor_role, created_at
        ) VALUES (?, ?, ?, ?, NULL, ?, 'NB-ADMIN', ?, ?, ?, ?, ?, ?, 'completed', '', ?, 'admin', ?)
      `).run(
        txId,
        refCode,
        idempotencyKey,
        customer.account_id,
        `Admin: ${req.auth!.email}`,
        txType,
        isDebit ? 'debit' : 'credit',
        amountCents,
        newBalance,
        description,
        operation.toUpperCase(),
        req.auth!.userId,
        now,
      );

      db.prepare(`
        INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
        VALUES (?, ?, ?, ?, 'admin', 0, ?)
      `).run(
        crypto.randomUUID(),
        customer.id,
        isDebit ? 'Account Debit Adjustment' : 'Account Credited',
        `${isDebit ? 'Debited' : 'Credited'} $${(amountCents / 100).toFixed(2)} (${description}). Balance: $${(newBalance / 100).toFixed(2)}.`,
        now,
      );

      db.prepare(`
        INSERT INTO admin_activity_logs (
          id, admin_user_id, admin_email, action_type, target_user_id, target_account_id,
          amount_cents, description, metadata_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        req.auth!.userId,
        req.auth!.email,
        operation.toUpperCase(),
        customer.id,
        customer.account_id,
        amountCents,
        `${isDebit ? 'Removed' : 'Credited'} $${(amountCents / 100).toFixed(2)} ${isDebit ? 'from' : 'to'} ${customer.full_name} (${customer.account_number}): ${description}`,
        JSON.stringify({ referenceCode: refCode, balanceAfterCents: newBalance }),
        now,
      );

      const tx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId);
      return { transaction: tx, newBalanceCents: newBalance };
    });

    res.status(201).json({ message: 'Balance adjustment recorded.', ...result });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'CUSTOMER_NOT_FOUND') {
      res.status(404).json({ error: 'Customer account not found.' });
      return;
    }
    if (code === 'INSUFFICIENT_CUSTOMER_BALANCE') {
      res.status(400).json({ error: 'Cannot debit more than the customer current balance ($0.00 floor).' });
      return;
    }
    res.status(500).json({ error: 'Failed to apply balance adjustment.' });
  }
});

adminRouter.post('/money/transfer', (req: AuthenticatedRequest, res) => {
  const fromUserId = cleanText(req.body?.fromUserId, 80);
  const toUserId = cleanText(req.body?.toUserId, 80);
  const description = cleanText(req.body?.description, 160);
  const idempotencyKey = cleanText(req.body?.idempotencyKey, 96);
  const amountCents = parseUsdToCents(req.body?.amount);

  if (!fromUserId || !toUserId || fromUserId === toUserId) {
    res.status(400).json({ error: 'Please choose two distinct customer accounts.' });
    return;
  }
  if (!amountCents) {
    res.status(400).json({ error: 'Please enter a valid positive USD transfer amount.' });
    return;
  }
  if (description.length < 3) {
    res.status(400).json({ error: 'Please provide a description for this administrator transfer.' });
    return;
  }
  if (!idempotencyKey) {
    res.status(400).json({ error: 'Missing idempotency token.' });
    return;
  }

  try {
    runInTransaction(() => {
      const existing = db
        .prepare('SELECT id FROM transactions WHERE idempotency_key = ?')
        .get(idempotencyKey);
      if (existing) {
        return;
      }

      const sender = db
        .prepare(`
          SELECT u.id, u.full_name, a.id AS account_id, a.account_number, a.balance_cents, a.available_balance_cents
          FROM users u JOIN accounts a ON a.user_id = u.id
          WHERE u.id = ? AND u.role = 'customer'
        `)
        .get(fromUserId) as
        | { id: string; full_name: string; account_id: string; account_number: string; balance_cents: number; available_balance_cents: number }
        | undefined;

      const recipient = db
        .prepare(`
          SELECT u.id, u.full_name, a.id AS account_id, a.account_number, a.balance_cents, a.available_balance_cents
          FROM users u JOIN accounts a ON a.user_id = u.id
          WHERE u.id = ? AND u.role = 'customer'
        `)
        .get(toUserId) as
        | { id: string; full_name: string; account_id: string; account_number: string; balance_cents: number; available_balance_cents: number }
        | undefined;

      if (!sender || !recipient) {
        throw new Error('ACCOUNT_NOT_FOUND');
      }
      if (sender.balance_cents < amountCents) {
        throw new Error('INSUFFICIENT_FUNDS');
      }

      const now = new Date().toISOString();
      const senderNew = sender.balance_cents - amountCents;
      const recipientNew = recipient.balance_cents + amountCents;
      const refCode = generateReferenceCode('ATR');

      db.prepare('UPDATE accounts SET balance_cents = ?, available_balance_cents = ? WHERE id = ?').run(
        senderNew,
        Math.max(0, sender.available_balance_cents - amountCents),
        sender.account_id,
      );

      db.prepare('UPDATE accounts SET balance_cents = ?, available_balance_cents = ? WHERE id = ?').run(
        recipientNew,
        recipient.available_balance_cents + amountCents,
        recipient.account_id,
      );

      db.prepare(`
        INSERT INTO transactions (
          id, reference_code, idempotency_key, account_id, counterparty_account_id,
          counterparty_name, counterparty_account_number, type, direction, amount_cents,
          balance_after_cents, description, payment_reference, status, failure_reason,
          actor_user_id, actor_role, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'transfer_out', 'debit', ?, ?, ?, ?, 'completed', '', ?, 'admin', ?)
      `).run(
        crypto.randomUUID(),
        `${refCode}-OUT`,
        idempotencyKey,
        sender.account_id,
        recipient.account_id,
        recipient.full_name,
        recipient.account_number,
        amountCents,
        senderNew,
        description,
        refCode,
        req.auth!.userId,
        now,
      );

      db.prepare(`
        INSERT INTO transactions (
          id, reference_code, idempotency_key, account_id, counterparty_account_id,
          counterparty_name, counterparty_account_number, type, direction, amount_cents,
          balance_after_cents, description, payment_reference, status, failure_reason,
          actor_user_id, actor_role, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'transfer_in', 'credit', ?, ?, ?, ?, 'completed', '', ?, 'admin', ?)
      `).run(
        crypto.randomUUID(),
        `${refCode}-IN`,
        `${idempotencyKey}-in`,
        recipient.account_id,
        sender.account_id,
        sender.full_name,
        sender.account_number,
        amountCents,
        recipientNew,
        description,
        refCode,
        req.auth!.userId,
        now,
      );

      db.prepare(`
        INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
        VALUES (?, ?, 'Administrative Transfer Out', ?, 'transfer', 0, ?)
      `).run(
        crypto.randomUUID(),
        sender.id,
        `$${(amountCents / 100).toFixed(2)} was transferred to ${recipient.full_name} (${description}).`,
        now,
      );

      db.prepare(`
        INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
        VALUES (?, ?, 'Administrative Transfer In', ?, 'transfer', 0, ?)
      `).run(
        crypto.randomUUID(),
        recipient.id,
        `Received $${(amountCents / 100).toFixed(2)} from ${sender.full_name} (${description}).`,
        now,
      );

      db.prepare(`
        INSERT INTO admin_activity_logs (
          id, admin_user_id, admin_email, action_type, target_user_id, target_account_id,
          amount_cents, description, metadata_json, created_at
        ) VALUES (?, ?, ?, 'ADMIN_TRANSFER', ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        req.auth!.userId,
        req.auth!.email,
        sender.id,
        sender.account_id,
        amountCents,
        `Transferred $${(amountCents / 100).toFixed(2)} from ${sender.full_name} (${sender.account_number}) to ${recipient.full_name} (${recipient.account_number}): ${description}`,
        JSON.stringify({ recipientUserId: recipient.id, referenceCode: refCode }),
        now,
      );
    });

    res.status(201).json({ message: 'Inter-account transfer completed.' });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'ACCOUNT_NOT_FOUND') {
      res.status(404).json({ error: 'Selected customer account not found.' });
      return;
    }
    if (code === 'INSUFFICIENT_FUNDS') {
      res.status(400).json({ error: 'Source account has insufficient funds for this transfer.' });
      return;
    }
    res.status(500).json({ error: 'Transfer failed.' });
  }
});

adminRouter.get('/bills', (_req, res) => {
  const bills = db
    .prepare(`
      SELECT b.*, u.full_name AS customer_name, u.email AS customer_email, a.account_number
      FROM bills b
      JOIN users u ON u.id = b.user_id
      JOIN accounts a ON a.id = b.account_id
      ORDER BY b.created_at DESC
    `)
    .all();

  res.json({ bills });
});

adminRouter.post('/bills', (req: AuthenticatedRequest, res) => {
  const scope = req.body?.scope === 'all' ? 'all' : 'single';
  const targetUserId = cleanText(req.body?.userId, 80);
  const title = cleanText(req.body?.title, 100);
  const description = cleanText(req.body?.description, 220);
  const dueDate = cleanText(req.body?.dueDate, 32);
  const amountCents = parseUsdToCents(req.body?.amount);

  if (title.length < 2 || description.length < 2 || !dueDate || !amountCents) {
    res.status(400).json({ error: 'Title, description, due date, and valid amount are required.' });
    return;
  }
  if (scope === 'single' && !targetUserId) {
    res.status(400).json({ error: 'Please select a customer for this bill.' });
    return;
  }

  try {
    const count = runInTransaction(() => {
      const targets =
        scope === 'all'
          ? (db
              .prepare(`
                SELECT u.id AS user_id, u.full_name, a.id AS account_id
                FROM users u JOIN accounts a ON a.user_id = u.id
                WHERE u.role = 'customer' AND u.status = 'active'
              `)
              .all() as Array<{ user_id: string; full_name: string; account_id: string }>)
          : (db
              .prepare(`
                SELECT u.id AS user_id, u.full_name, a.id AS account_id
                FROM users u JOIN accounts a ON a.user_id = u.id
                WHERE u.id = ? AND u.role = 'customer'
              `)
              .all(targetUserId) as Array<{ user_id: string; full_name: string; account_id: string }>);

      if (targets.length === 0) {
        throw new Error('NO_TARGETS');
      }

      const now = new Date().toISOString();
      for (const t of targets) {
        db.prepare(`
          INSERT INTO bills (
            id, account_id, user_id, title, description, amount_cents, due_date,
            status, paid_transaction_id, paid_at, issued_by_admin_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'unpaid', NULL, NULL, ?, ?)
        `).run(
          crypto.randomUUID(),
          t.account_id,
          t.user_id,
          title,
          description,
          amountCents,
          dueDate,
          req.auth!.userId,
          now,
        );

        db.prepare(`
          INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
          VALUES (?, ?, 'New Bill Issued', ?, 'bill', 0, ?)
        `).run(
          crypto.randomUUID(),
          t.user_id,
          `A new bill "${title}" for $${(amountCents / 100).toFixed(2)} is due on ${dueDate}.`,
          now,
        );
      }

      db.prepare(`
        INSERT INTO admin_activity_logs (
          id, admin_user_id, admin_email, action_type, target_user_id, target_account_id,
          amount_cents, description, metadata_json, created_at
        ) VALUES (?, ?, ?, 'ISSUE_BILL', ?, ?, ?, ?, ?, ?)
      `).run(
        crypto.randomUUID(),
        req.auth!.userId,
        req.auth!.email,
        scope === 'all' ? null : targets[0].user_id,
        scope === 'all' ? null : targets[0].account_id,
        amountCents,
        scope === 'all'
          ? `Issued "${title}" ($${(amountCents / 100).toFixed(2)}) to all ${targets.length} active customers`
          : `Issued "${title}" ($${(amountCents / 100).toFixed(2)}) to ${targets[0].full_name}`,
        JSON.stringify({ scope, recipientCount: targets.length, dueDate }),
        now,
      );

      return targets.length;
    });

    res.status(201).json({ message: `Issued bill to ${count} customer(s).`, count });
  } catch (err) {
    if (err instanceof Error && err.message === 'NO_TARGETS') {
      res.status(404).json({ error: 'No matching active customers found.' });
      return;
    }
    res.status(500).json({ error: 'Unable to issue bill.' });
  }
});

adminRouter.patch('/bills/:billId/cancel', (req: AuthenticatedRequest, res) => {
  const billId = cleanText(req.params.billId, 80);

  try {
    runInTransaction(() => {
      const bill = db
        .prepare('SELECT id, user_id, account_id, title, amount_cents, status FROM bills WHERE id = ?')
        .get(billId) as
        | {
            id: string;
            user_id: string;
            account_id: string;
            title: string;
            amount_cents: number;
            status: string;
          }
        | undefined;

      if (!bill) {
        throw new Error('NOT_FOUND');
      }
      if (bill.status !== 'unpaid') {
        throw new Error('NOT_UNPAID');
      }

      const now = new Date().toISOString();
      db.prepare("UPDATE bills SET status = 'cancelled' WHERE id = ?").run(billId);

      db.prepare(`
        INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
        VALUES (?, ?, 'Bill Cancelled', ?, 'bill', 0, ?)
      `).run(
        crypto.randomUUID(),
        bill.user_id,
        `Your bill "${bill.title}" ($${(bill.amount_cents / 100).toFixed(2)}) has been cancelled by administration.`,
        now,
      );

      db.prepare(`
        INSERT INTO admin_activity_logs (
          id, admin_user_id, admin_email, action_type, target_user_id, target_account_id,
          amount_cents, description, metadata_json, created_at
        ) VALUES (?, ?, ?, 'CANCEL_BILL', ?, ?, ?, ?, '{}', ?)
      `).run(
        crypto.randomUUID(),
        req.auth!.userId,
        req.auth!.email,
        bill.user_id,
        bill.account_id,
        bill.amount_cents,
        `Cancelled unpaid bill "${bill.title}" ($${(bill.amount_cents / 100).toFixed(2)})`,
        now,
      );
    });

    res.json({ message: 'Bill cancelled.' });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'NOT_FOUND') {
      res.status(404).json({ error: 'Bill not found.' });
      return;
    }
    if (code === 'NOT_UNPAID') {
      res.status(400).json({ error: 'Only unpaid bills can be cancelled.' });
      return;
    }
    res.status(500).json({ error: 'Could not cancel bill.' });
  }
});

adminRouter.get('/transactions', (req, res) => {
  const search = cleanText(req.query.q, 100);
  const type = cleanText(req.query.type, 40);
  const status = cleanText(req.query.status, 20);
  const like = `%${search}%`;

  const clauses = [
    '(u.full_name LIKE ? OR u.email LIKE ? OR a.account_number LIKE ? OR t.reference_code LIKE ? OR t.description LIKE ?)',
  ];
  const params: string[] = [like, like, like, like, like];

  if (type && type !== 'all') {
    clauses.push('t.type = ?');
    params.push(type);
  }
  if (status && status !== 'all') {
    clauses.push('t.status = ?');
    params.push(status);
  }

  const sql = `
    SELECT t.*, u.full_name AS customer_name, u.email AS customer_email, a.account_number
    FROM transactions t
    JOIN accounts a ON a.id = t.account_id
    JOIN users u ON u.id = a.user_id
    WHERE ${clauses.join(' AND ')}
    ORDER BY t.created_at DESC
    LIMIT 250
  `;

  const transactions = db.prepare(sql).all(...params);
  res.json({ transactions });
});

adminRouter.get('/audit-logs', (_req, res) => {
  const logs = db
    .prepare('SELECT * FROM admin_activity_logs ORDER BY created_at DESC LIMIT 250')
    .all();

  res.json({ logs });
});
