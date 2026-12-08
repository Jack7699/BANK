import crypto from 'node:crypto';
import { Router } from 'express';
import { db, generateReferenceCode, runInTransaction } from '../db.ts';
import {
  cleanText,
  parseUsdToCents,
  requireCustomer,
  type AuthenticatedRequest,
} from '../security.ts';

export const customerRouter = Router();

customerRouter.use(requireCustomer);

interface AccountRow {
  id: string;
  user_id: string;
  account_number: string;
  iban: string;
  balance_cents: number;
  available_balance_cents: number;
  currency: string;
  status: 'active' | 'suspended';
  created_at: string;
}

customerRouter.get('/dashboard', (req: AuthenticatedRequest, res) => {
  const userId = req.auth!.userId;

  const user = db
    .prepare('SELECT id, email, full_name, phone, country, status, created_at FROM users WHERE id = ?')
    .get(userId) as
    | {
        id: string;
        email: string;
        full_name: string;
        phone: string;
        country: string;
        status: 'active' | 'suspended';
        created_at: string;
      }
    | undefined;

  const account = db
    .prepare('SELECT * FROM accounts WHERE user_id = ?')
    .get(userId) as AccountRow | undefined;

  if (!user || !account) {
    res.status(404).json({ error: 'Customer banking account not found.' });
    return;
  }

  const card = db
    .prepare('SELECT * FROM virtual_cards WHERE account_id = ? LIMIT 1')
    .get(account.id);

  const transactions = db
    .prepare('SELECT * FROM transactions WHERE account_id = ? ORDER BY created_at DESC LIMIT 100')
    .all(account.id);

  const bills = db
    .prepare('SELECT * FROM bills WHERE user_id = ? ORDER BY status ASC, due_date ASC, created_at DESC')
    .all(userId);

  const notifications = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(userId);

  const statsRow = db
    .prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN status = 'completed' AND direction = 'credit' THEN amount_cents ELSE 0 END), 0) AS total_income_cents,
        COALESCE(SUM(CASE WHEN status = 'completed' AND direction = 'debit' THEN amount_cents ELSE 0 END), 0) AS total_spending_cents,
        COALESCE(SUM(CASE WHEN status = 'completed' AND type = 'payment' THEN amount_cents ELSE 0 END), 0) AS card_payments_cents,
        COALESCE(SUM(CASE WHEN status = 'completed' AND type = 'bill_payment' THEN amount_cents ELSE 0 END), 0) AS bill_payments_cents,
        COALESCE(SUM(CASE WHEN status = 'completed' AND type = 'transfer_out' THEN amount_cents ELSE 0 END), 0) AS transfers_sent_cents
      FROM transactions
      WHERE account_id = ?
    `)
    .get(account.id) as {
    total_income_cents: number;
    total_spending_cents: number;
    card_payments_cents: number;
    bill_payments_cents: number;
    transfers_sent_cents: number;
  };

  res.json({
    user,
    account,
    card,
    transactions,
    bills,
    notifications,
    stats: statsRow,
  });
});

customerRouter.get('/recipients', (req: AuthenticatedRequest, res) => {
  const userId = req.auth!.userId;
  const query = cleanText(req.query.q, 80);
  const like = `%${query}%`;

  const rows = db
    .prepare(`
      SELECT u.id AS user_id, u.full_name, u.country, a.id AS account_id, a.account_number
      FROM users u
      JOIN accounts a ON a.user_id = u.id
      WHERE u.role = 'customer'
        AND u.id != ?
        AND u.status = 'active'
        AND a.status = 'active'
        AND (u.full_name LIKE ? OR a.account_number LIKE ?)
      ORDER BY u.full_name ASC
      LIMIT 20
    `)
    .all(userId, like, like);

  res.json({ recipients: rows });
});

customerRouter.post('/pay', (req: AuthenticatedRequest, res) => {
  const userId = req.auth!.userId;
  const description = cleanText(req.body?.description, 140);
  const paymentReference = cleanText(req.body?.reference, 64);
  const idempotencyKey = cleanText(req.body?.idempotencyKey, 96);
  const amountCents = parseUsdToCents(req.body?.amount);

  if (description.length < 2) {
    res.status(400).json({ error: 'Please provide a payment description (e.g., Netflix, Groceries).' });
    return;
  }
  if (!amountCents) {
    res.status(400).json({ error: 'Please enter a valid positive payment amount in USD.' });
    return;
  }
  if (!idempotencyKey) {
    res.status(400).json({ error: 'Missing payment submission token. Please try again.' });
    return;
  }

  try {
    const result = runInTransaction(() => {
      const existing = db
        .prepare('SELECT * FROM transactions WHERE idempotency_key = ?')
        .get(idempotencyKey) as Record<string, unknown> | undefined;

      if (existing) {
        const account = db
          .prepare('SELECT balance_cents, available_balance_cents FROM accounts WHERE user_id = ?')
          .get(userId) as { balance_cents: number; available_balance_cents: number };
        if (existing.status === 'rejected') {
          return {
            ok: false as const,
            statusCode: 400,
            error: String(existing.failure_reason || 'Insufficient funds.'),
            transaction: existing,
            balanceCents: account.balance_cents,
          };
        }
        return {
          ok: true as const,
          transaction: existing,
          balanceCents: account.balance_cents,
        };
      }

      const user = db
        .prepare('SELECT status FROM users WHERE id = ?')
        .get(userId) as { status: string } | undefined;
      const account = db
        .prepare('SELECT * FROM accounts WHERE user_id = ?')
        .get(userId) as AccountRow | undefined;

      if (!user || !account) {
        throw new Error('ACCOUNT_NOT_FOUND');
      }
      if (user.status === 'suspended' || account.status === 'suspended') {
        throw new Error('ACCOUNT_SUSPENDED');
      }

      const now = new Date().toISOString();

      if (account.available_balance_cents <= 0 || account.available_balance_cents < amountCents) {
        const reason =
          account.available_balance_cents <= 0
            ? 'Payment declined: your available balance is $0.00.'
            : `Insufficient available funds. Needed $${(amountCents / 100).toFixed(2)}, available $${(account.available_balance_cents / 100).toFixed(2)}.`;

        const rejectedId = crypto.randomUUID();
        const refCode = generateReferenceCode('REJ');
        db.prepare(`
          INSERT INTO transactions (
            id, reference_code, idempotency_key, account_id, counterparty_account_id,
            counterparty_name, counterparty_account_number, type, direction, amount_cents,
            balance_after_cents, description, payment_reference, status, failure_reason,
            actor_user_id, actor_role, created_at
          ) VALUES (?, ?, ?, ?, NULL, ?, '', 'payment', 'none', ?, ?, ?, ?, 'rejected', ?, ?, 'customer', ?)
        `).run(
          rejectedId,
          refCode,
          idempotencyKey,
          account.id,
          description,
          amountCents,
          account.balance_cents,
          description,
          paymentReference,
          reason,
          userId,
          now,
        );

        db.prepare(`
          INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
          VALUES (?, ?, 'Payment Declined — Insufficient Funds', ?, 'payment', 0, ?)
        `).run(
          crypto.randomUUID(),
          userId,
          `Payment of $${(amountCents / 100).toFixed(2)} for "${description}" was rejected due to insufficient funds.`,
          now,
        );

        const rejectedTx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(rejectedId);
        return {
          ok: false as const,
          statusCode: 400,
          error: reason,
          transaction: rejectedTx,
          balanceCents: account.balance_cents,
        };
      }

      const newBalance = account.balance_cents - amountCents;
      const newAvailable = account.available_balance_cents - amountCents;

      db.prepare(`
        UPDATE accounts
        SET balance_cents = ?, available_balance_cents = ?
        WHERE id = ?
      `).run(newBalance, newAvailable, account.id);

      const txId = crypto.randomUUID();
      const refCode = generateReferenceCode('PAY');

      db.prepare(`
        INSERT INTO transactions (
          id, reference_code, idempotency_key, account_id, counterparty_account_id,
          counterparty_name, counterparty_account_number, type, direction, amount_cents,
          balance_after_cents, description, payment_reference, status, failure_reason,
          actor_user_id, actor_role, created_at
        ) VALUES (?, ?, ?, ?, NULL, ?, '', 'payment', 'debit', ?, ?, ?, ?, 'completed', '', ?, 'customer', ?)
      `).run(
        txId,
        refCode,
        idempotencyKey,
        account.id,
        description,
        amountCents,
        newBalance,
        description,
        paymentReference,
        userId,
        now,
      );

      db.prepare(`
        INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
        VALUES (?, ?, 'Payment Confirmed', ?, 'payment', 0, ?)
      `).run(
        crypto.randomUUID(),
        userId,
        `Paid $${(amountCents / 100).toFixed(2)} for "${description}". New balance: $${(newBalance / 100).toFixed(2)}.`,
        now,
      );

      const tx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId);
      return { ok: true as const, transaction: tx, balanceCents: newBalance };
    });

    if (!result.ok) {
      res.status(result.statusCode).json({
        error: result.error,
        transaction: result.transaction,
        balanceCents: result.balanceCents,
      });
      return;
    }

    res.status(201).json({
      message: 'Payment processed successfully.',
      transaction: result.transaction,
      balanceCents: result.balanceCents,
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'ACCOUNT_SUSPENDED') {
      res.status(403).json({ error: 'Your account is currently suspended. Contact Norden Bank administration.' });
      return;
    }
    res.status(500).json({ error: 'Unable to process payment.' });
  }
});

customerRouter.post('/transfer', (req: AuthenticatedRequest, res) => {
  const userId = req.auth!.userId;
  const recipientAccountNumber = cleanText(req.body?.recipientAccountNumber, 64).toUpperCase();
  const description = cleanText(req.body?.description, 140) || 'Account transfer';
  const idempotencyKey = cleanText(req.body?.idempotencyKey, 96);
  const amountCents = parseUsdToCents(req.body?.amount);

  if (!recipientAccountNumber) {
    res.status(400).json({ error: 'Please select a recipient account.' });
    return;
  }
  if (!amountCents) {
    res.status(400).json({ error: 'Please enter a valid transfer amount in USD.' });
    return;
  }
  if (!idempotencyKey) {
    res.status(400).json({ error: 'Missing transfer submission token.' });
    return;
  }

  try {
    const result = runInTransaction(() => {
      const existing = db
        .prepare('SELECT * FROM transactions WHERE idempotency_key = ?')
        .get(idempotencyKey) as Record<string, unknown> | undefined;

      if (existing) {
        const senderAcc = db
          .prepare('SELECT balance_cents FROM accounts WHERE user_id = ?')
          .get(userId) as { balance_cents: number };
        return {
          transaction: existing,
          balanceCents: senderAcc.balance_cents,
        };
      }

      const senderUser = db
        .prepare('SELECT id, full_name, status FROM users WHERE id = ?')
        .get(userId) as { id: string; full_name: string; status: string } | undefined;
      const senderAccount = db
        .prepare('SELECT * FROM accounts WHERE user_id = ?')
        .get(userId) as AccountRow | undefined;

      if (!senderUser || !senderAccount) {
        throw new Error('SENDER_NOT_FOUND');
      }
      if (senderUser.status === 'suspended' || senderAccount.status === 'suspended') {
        throw new Error('ACCOUNT_SUSPENDED');
      }

      const recipientRow = db
        .prepare(`
          SELECT a.*, u.full_name AS owner_name, u.status AS owner_status
          FROM accounts a
          JOIN users u ON u.id = a.user_id
          WHERE UPPER(a.account_number) = ? AND u.role = 'customer'
        `)
        .get(recipientAccountNumber) as (AccountRow & { owner_name: string; owner_status: string }) | undefined;

      if (!recipientRow) {
        throw new Error('RECIPIENT_NOT_FOUND');
      }
      if (recipientRow.id === senderAccount.id) {
        throw new Error('SELF_TRANSFER');
      }

      if (senderAccount.available_balance_cents <= 0 || senderAccount.available_balance_cents < amountCents) {
        throw new Error('INSUFFICIENT_FUNDS');
      }

      const now = new Date().toISOString();
      const senderNewBalance = senderAccount.balance_cents - amountCents;
      const senderNewAvail = senderAccount.available_balance_cents - amountCents;
      const recipientNewBalance = recipientRow.balance_cents + amountCents;
      const recipientNewAvail = recipientRow.available_balance_cents + amountCents;

      db.prepare(`
        UPDATE accounts SET balance_cents = ?, available_balance_cents = ? WHERE id = ?
      `).run(senderNewBalance, senderNewAvail, senderAccount.id);

      db.prepare(`
        UPDATE accounts SET balance_cents = ?, available_balance_cents = ? WHERE id = ?
      `).run(recipientNewBalance, recipientNewAvail, recipientRow.id);

      const outId = crypto.randomUUID();
      const inId = crypto.randomUUID();
      const baseRef = generateReferenceCode('TRF');

      db.prepare(`
        INSERT INTO transactions (
          id, reference_code, idempotency_key, account_id, counterparty_account_id,
          counterparty_name, counterparty_account_number, type, direction, amount_cents,
          balance_after_cents, description, payment_reference, status, failure_reason,
          actor_user_id, actor_role, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'transfer_out', 'debit', ?, ?, ?, ?, 'completed', '', ?, 'customer', ?)
      `).run(
        outId,
        `${baseRef}-OUT`,
        idempotencyKey,
        senderAccount.id,
        recipientRow.id,
        recipientRow.owner_name,
        recipientRow.account_number,
        amountCents,
        senderNewBalance,
        description,
        baseRef,
        userId,
        now,
      );

      db.prepare(`
        INSERT INTO transactions (
          id, reference_code, idempotency_key, account_id, counterparty_account_id,
          counterparty_name, counterparty_account_number, type, direction, amount_cents,
          balance_after_cents, description, payment_reference, status, failure_reason,
          actor_user_id, actor_role, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'transfer_in', 'credit', ?, ?, ?, ?, 'completed', '', ?, 'customer', ?)
      `).run(
        inId,
        `${baseRef}-IN`,
        `${idempotencyKey}-in`,
        recipientRow.id,
        senderAccount.id,
        senderUser.full_name,
        senderAccount.account_number,
        amountCents,
        recipientNewBalance,
        description,
        baseRef,
        userId,
        now,
      );

      db.prepare(`
        INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
        VALUES (?, ?, 'Transfer Sent', ?, 'transfer', 0, ?)
      `).run(
        crypto.randomUUID(),
        userId,
        `Transferred $${(amountCents / 100).toFixed(2)} to ${recipientRow.owner_name} (${recipientRow.account_number}).`,
        now,
      );

      db.prepare(`
        INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
        VALUES (?, ?, 'Transfer Received', ?, 'transfer', 0, ?)
      `).run(
        crypto.randomUUID(),
        recipientRow.user_id,
        `Received $${(amountCents / 100).toFixed(2)} from ${senderUser.full_name} (${senderAccount.account_number}).`,
        now,
      );

      const tx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(outId);
      return { transaction: tx, balanceCents: senderNewBalance };
    });

    res.status(201).json({
      message: 'Transfer completed atomically.',
      transaction: result.transaction,
      balanceCents: result.balanceCents,
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'ACCOUNT_SUSPENDED') {
      res.status(403).json({ error: 'Your account is suspended and cannot send transfers.' });
      return;
    }
    if (code === 'RECIPIENT_NOT_FOUND') {
      res.status(404).json({ error: 'Recipient account number was not found.' });
      return;
    }
    if (code === 'SELF_TRANSFER') {
      res.status(400).json({ error: 'You cannot transfer funds to your own account.' });
      return;
    }
    if (code === 'INSUFFICIENT_FUNDS') {
      res.status(400).json({ error: 'Insufficient available balance to complete this transfer.' });
      return;
    }
    res.status(500).json({ error: 'Transfer failed. No balances were modified.' });
  }
});

customerRouter.post('/bills/:billId/pay', (req: AuthenticatedRequest, res) => {
  const userId = req.auth!.userId;
  const billId = cleanText(req.params.billId, 80);
  const idempotencyKey = cleanText(req.body?.idempotencyKey, 96);

  if (!billId || !idempotencyKey) {
    res.status(400).json({ error: 'Invalid bill payment request.' });
    return;
  }

  try {
    const result = runInTransaction(() => {
      const existing = db
        .prepare('SELECT * FROM transactions WHERE idempotency_key = ?')
        .get(idempotencyKey) as Record<string, unknown> | undefined;

      if (existing) {
        const acc = db
          .prepare('SELECT balance_cents FROM accounts WHERE user_id = ?')
          .get(userId) as { balance_cents: number };
        return { transaction: existing, balanceCents: acc.balance_cents };
      }

      const user = db
        .prepare('SELECT status FROM users WHERE id = ?')
        .get(userId) as { status: string } | undefined;
      const account = db
        .prepare('SELECT * FROM accounts WHERE user_id = ?')
        .get(userId) as AccountRow | undefined;
      const bill = db
        .prepare('SELECT * FROM bills WHERE id = ? AND user_id = ?')
        .get(billId, userId) as
        | {
            id: string;
            title: string;
            description: string;
            amount_cents: number;
            status: 'unpaid' | 'paid' | 'cancelled';
          }
        | undefined;

      if (!user || !account) {
        throw new Error('ACCOUNT_NOT_FOUND');
      }
      if (user.status === 'suspended' || account.status === 'suspended') {
        throw new Error('ACCOUNT_SUSPENDED');
      }
      if (!bill) {
        throw new Error('BILL_NOT_FOUND');
      }
      if (bill.status !== 'unpaid') {
        throw new Error('BILL_NOT_UNPAID');
      }
      if (account.available_balance_cents <= 0 || account.available_balance_cents < bill.amount_cents) {
        throw new Error('INSUFFICIENT_FUNDS');
      }

      const now = new Date().toISOString();
      const newBalance = account.balance_cents - bill.amount_cents;
      const newAvail = account.available_balance_cents - bill.amount_cents;

      db.prepare('UPDATE accounts SET balance_cents = ?, available_balance_cents = ? WHERE id = ?').run(
        newBalance,
        newAvail,
        account.id,
      );

      const txId = crypto.randomUUID();
      const refCode = generateReferenceCode('BIL');

      db.prepare(`
        INSERT INTO transactions (
          id, reference_code, idempotency_key, account_id, counterparty_account_id,
          counterparty_name, counterparty_account_number, type, direction, amount_cents,
          balance_after_cents, description, payment_reference, status, failure_reason,
          actor_user_id, actor_role, created_at
        ) VALUES (?, ?, ?, ?, NULL, ?, 'NB-BILLING', 'bill_payment', 'debit', ?, ?, ?, ?, 'completed', '', ?, 'customer', ?)
      `).run(
        txId,
        refCode,
        idempotencyKey,
        account.id,
        bill.title,
        bill.amount_cents,
        newBalance,
        `Bill: ${bill.title} — ${bill.description}`,
        bill.id.slice(0, 8).toUpperCase(),
        userId,
        now,
      );

      db.prepare(`
        UPDATE bills SET status = 'paid', paid_transaction_id = ?, paid_at = ? WHERE id = ?
      `).run(txId, now, bill.id);

      db.prepare(`
        INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
        VALUES (?, ?, 'Bill Paid', ?, 'bill', 0, ?)
      `).run(
        crypto.randomUUID(),
        userId,
        `Paid bill "${bill.title}" ($${(bill.amount_cents / 100).toFixed(2)}). Receipt: ${refCode}.`,
        now,
      );

      const tx = db.prepare('SELECT * FROM transactions WHERE id = ?').get(txId);
      return { transaction: tx, balanceCents: newBalance };
    });

    res.status(200).json({
      message: 'Bill paid successfully.',
      transaction: result.transaction,
      balanceCents: result.balanceCents,
    });
  } catch (err) {
    const code = err instanceof Error ? err.message : '';
    if (code === 'ACCOUNT_SUSPENDED') {
      res.status(403).json({ error: 'Account is suspended and cannot pay bills.' });
      return;
    }
    if (code === 'BILL_NOT_FOUND') {
      res.status(404).json({ error: 'Bill not found.' });
      return;
    }
    if (code === 'BILL_NOT_UNPAID') {
      res.status(400).json({ error: 'This bill has already been paid or cancelled.' });
      return;
    }
    if (code === 'INSUFFICIENT_FUNDS') {
      res.status(400).json({ error: 'Insufficient available balance to pay this bill.' });
      return;
    }
    res.status(500).json({ error: 'Could not pay bill.' });
  }
});

customerRouter.patch('/card/status', (req: AuthenticatedRequest, res) => {
  const userId = req.auth!.userId;
  const status = req.body?.status === 'frozen' ? 'frozen' : 'active';

  const card = db
    .prepare('SELECT id FROM virtual_cards WHERE user_id = ? LIMIT 1')
    .get(userId) as { id: string } | undefined;

  if (!card) {
    res.status(404).json({ error: 'Virtual debit card not found.' });
    return;
  }

  db.prepare('UPDATE virtual_cards SET status = ? WHERE id = ?').run(status, card.id);
  const updated = db.prepare('SELECT * FROM virtual_cards WHERE id = ?').get(card.id);
  res.json({ card: updated });
});

customerRouter.patch('/card/limit', (req: AuthenticatedRequest, res) => {
  const userId = req.auth!.userId;
  const limitCents = parseUsdToCents(req.body?.monthlyLimitUsd);
  if (!limitCents) {
    res.status(400).json({ error: 'Please specify a valid positive monthly card limit.' });
    return;
  }

  const card = db
    .prepare('SELECT id FROM virtual_cards WHERE user_id = ? LIMIT 1')
    .get(userId) as { id: string } | undefined;
  if (!card) {
    res.status(404).json({ error: 'Virtual debit card not found.' });
    return;
  }

  db.prepare('UPDATE virtual_cards SET monthly_limit_cents = ? WHERE id = ?').run(limitCents, card.id);
  const updated = db.prepare('SELECT * FROM virtual_cards WHERE id = ?').get(card.id);
  res.json({ card: updated });
});

customerRouter.post('/notifications/read', (req: AuthenticatedRequest, res) => {
  const userId = req.auth!.userId;
  const notificationId = cleanText(req.body?.notificationId, 80);

  if (notificationId) {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(notificationId, userId);
  } else {
    db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(userId);
  }

  res.json({ ok: true });
});
