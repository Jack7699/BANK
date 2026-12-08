import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

function resolveDatabasePath(): string {
  const localPath = path.resolve(process.cwd(), 'norden_bank.db');
  if (process.env.VERCEL) {
    return path.join(os.tmpdir(), 'norden_bank.db');
  }
  try {
    fs.accessSync(process.cwd(), fs.constants.W_OK);
    return localPath;
  } catch {
    return path.join(os.tmpdir(), 'norden_bank.db');
  }
}

const DB_PATH = resolveDatabasePath();

export const db = new DatabaseSync(DB_PATH, {
  enableForeignKeyConstraints: true,
  timeout: 5000,
});

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

let initialized = false;

export function ensureDatabaseInitialized(): void {
  if (!initialized) {
    initDatabase();
    initialized = true;
  }
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('customer', 'admin')),
      phone TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT 'Sweden',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      account_number TEXT NOT NULL UNIQUE,
      iban TEXT NOT NULL UNIQUE,
      balance_cents INTEGER NOT NULL DEFAULT 0 CHECK(balance_cents >= 0),
      available_balance_cents INTEGER NOT NULL DEFAULT 0 CHECK(available_balance_cents >= 0),
      currency TEXT NOT NULL DEFAULT 'USD',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      reference_code TEXT NOT NULL UNIQUE,
      idempotency_key TEXT UNIQUE,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      counterparty_account_id TEXT REFERENCES accounts(id),
      counterparty_name TEXT NOT NULL DEFAULT '',
      counterparty_account_number TEXT NOT NULL DEFAULT '',
      type TEXT NOT NULL CHECK(type IN ('payment', 'transfer_out', 'transfer_in', 'bill_payment', 'admin_credit', 'admin_debit', 'deposit')),
      direction TEXT NOT NULL CHECK(direction IN ('credit', 'debit', 'none')),
      amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
      balance_after_cents INTEGER NOT NULL CHECK(balance_after_cents >= 0),
      description TEXT NOT NULL,
      payment_reference TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL CHECK(status IN ('completed', 'rejected')),
      failure_reason TEXT NOT NULL DEFAULT '',
      actor_user_id TEXT NOT NULL REFERENCES users(id),
      actor_role TEXT NOT NULL CHECK(actor_role IN ('customer', 'admin')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bills (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'unpaid' CHECK(status IN ('unpaid', 'paid', 'cancelled')),
      paid_transaction_id TEXT REFERENCES transactions(id),
      paid_at TEXT,
      issued_by_admin_id TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS virtual_cards (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      card_holder TEXT NOT NULL,
      card_number_masked TEXT NOT NULL,
      card_last4 TEXT NOT NULL,
      full_number_formatted TEXT NOT NULL,
      expiry_month TEXT NOT NULL,
      expiry_year TEXT NOT NULL,
      cvv_masked TEXT NOT NULL,
      cvv_code TEXT NOT NULL,
      monthly_limit_cents INTEGER NOT NULL DEFAULT 500000,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'frozen')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('payment', 'transfer', 'bill', 'admin', 'security')),
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS admin_activity_logs (
      id TEXT PRIMARY KEY,
      admin_user_id TEXT NOT NULL REFERENCES users(id),
      admin_email TEXT NOT NULL,
      action_type TEXT NOT NULL,
      target_user_id TEXT,
      target_account_id TEXT,
      amount_cents INTEGER,
      description TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS bank_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_transactions_account_created ON transactions(account_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_bills_user_status ON bills(user_id, status);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_created ON notifications(user_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_admin_logs_created ON admin_activity_logs(created_at DESC);
  `);

  db.prepare(`
    INSERT OR IGNORE INTO bank_settings (key, value) VALUES ('default_starting_balance_cents', '100000')
  `).run();

  seedDirectoryRecipients();
}

export function runInTransaction<T>(fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // Ignore rollback errors if transaction already closed
    }
    throw error;
  }
}

export function getDefaultStartingBalanceCents(): number {
  const row = db
    .prepare('SELECT value FROM bank_settings WHERE key = ?')
    .get('default_starting_balance_cents') as { value: string } | undefined;
  const parsed = row ? Number.parseInt(row.value, 10) : 100000;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 100000;
}

export function generateAccountNumber(): string {
  const part1 = crypto.randomInt(1000, 9999);
  const part2 = crypto.randomInt(1000, 9999);
  const part3 = crypto.randomInt(10, 99);
  return `NB-${part1}-${part2}-${part3}`;
}

export function generateIban(): string {
  const check = crypto.randomInt(10, 99);
  const b1 = crypto.randomInt(1000, 9999);
  const b2 = crypto.randomInt(1000, 9999);
  const b3 = crypto.randomInt(1000, 9999);
  const b4 = crypto.randomInt(1000, 9999);
  return `SE${check} 5000 ${b1} ${b2} ${b3} ${b4}`;
}

export function generateReferenceCode(prefix = 'TXN'): string {
  const num = crypto.randomInt(100000, 999999);
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${prefix}-${num}-${suffix}`;
}

export function generateVirtualCardDetails(fullName: string) {
  const g2 = String(crypto.randomInt(1000, 9999));
  const g3 = String(crypto.randomInt(1000, 9999));
  const last4 = String(crypto.randomInt(1000, 9999));
  const fullNumberFormatted = `4532 ${g2} ${g3} ${last4}`;
  const cardNumberMasked = `4532 •••• •••• ${last4}`;
  const now = new Date();
  const expiryMonth = String(now.getMonth() + 1).padStart(2, '0');
  const expiryYear = String((now.getFullYear() + 4) % 100).padStart(2, '0');
  const cvvCode = String(crypto.randomInt(100, 999));

  return {
    cardHolder: fullName.toUpperCase(),
    cardNumberMasked,
    cardLast4: last4,
    fullNumberFormatted,
    expiryMonth,
    expiryYear,
    cvvMasked: '•••',
    cvvCode,
  };
}

function seedDirectoryRecipients(): void {
  const existing = db
    .prepare("SELECT COUNT(*) as count FROM users WHERE role = 'customer'")
    .get() as { count: number };

  if (existing.count > 0) {
    return;
  }

  const now = new Date().toISOString();
  const seedCustomers = [
    {
      email: 'astrid.lindqvist@norden-sim.example',
      fullName: 'Astrid Lindqvist',
      country: 'Sweden',
      phone: '+46 70 412 8890',
      balanceCents: 245000,
    },
    {
      email: 'henrik.vestergaard@norden-sim.example',
      fullName: 'Henrik Vestergaard',
      country: 'Denmark',
      phone: '+45 21 89 44 10',
      balanceCents: 182500,
    },
    {
      email: 'sofia.korhonen@norden-sim.example',
      fullName: 'Sofia Korhonen',
      country: 'Finland',
      phone: '+358 40 712 3309',
      balanceCents: 319000,
    },
  ];

  runInTransaction(() => {
    for (const c of seedCustomers) {
      const userId = crypto.randomUUID();
      const accountId = crypto.randomUUID();
      const accountNumber = generateAccountNumber();
      const iban = generateIban();
      const card = generateVirtualCardDetails(c.fullName);

      db.prepare(`
        INSERT INTO users (id, email, full_name, password_hash, role, phone, country, status, created_at)
        VALUES (?, ?, ?, '!directory_seed', 'customer', ?, ?, 'active', ?)
      `).run(userId, c.email, c.fullName, c.phone, c.country, now);

      db.prepare(`
        INSERT INTO accounts (id, user_id, account_number, iban, balance_cents, available_balance_cents, currency, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'USD', 'active', ?)
      `).run(accountId, userId, accountNumber, iban, c.balanceCents, c.balanceCents, now);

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

      db.prepare(`
        INSERT INTO transactions (
          id, reference_code, idempotency_key, account_id, counterparty_account_id,
          counterparty_name, counterparty_account_number, type, direction, amount_cents,
          balance_after_cents, description, payment_reference, status, failure_reason,
          actor_user_id, actor_role, created_at
        ) VALUES (?, ?, ?, ?, NULL, 'Norden Bank Reserve', 'NB-RESERVE', 'deposit', 'credit', ?, ?, 'Initial simulated opening credit', 'OPENING-BALANCE', 'completed', '', ?, 'admin', ?)
      `).run(
        crypto.randomUUID(),
        generateReferenceCode('DEP'),
        `seed-${userId}`,
        accountId,
        c.balanceCents,
        c.balanceCents,
        userId,
        now,
      );
    }
  });
}
