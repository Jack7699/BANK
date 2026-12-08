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
  requireAuth,
  signAuthToken,
  verifyConstantString,
  verifyPassword,
  type AuthenticatedRequest,
} from '../security.ts';

export const authRouter = Router();

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 160;
}

authRouter.get('/admin-status', (_req, res) => {
  const adminRow = db
    .prepare("SELECT id, email, full_name FROM users WHERE role = 'admin' LIMIT 1")
    .get() as { id: string; email: string; full_name: string } | undefined;
  const envPasscodeActive = Boolean(process.env.NORDEN_ADMIN_PASSCODE?.trim());

  res.json({
    adminClaimed: Boolean(adminRow),
    envPasscodeActive,
  });
});

authRouter.post('/admin-setup', (req, res) => {
  const envPasscode = process.env.NORDEN_ADMIN_PASSCODE?.trim();
  if (envPasscode) {
    res.status(403).json({
      error: 'Administrator passcode is managed by server environment configuration.',
    });
    return;
  }

  const fullName = cleanText(req.body?.fullName, 100);
  const email = cleanText(req.body?.email, 160).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (fullName.length < 2) {
    res.status(400).json({ error: 'Please enter the administrator full name.' });
    return;
  }
  if (!isValidEmail(email)) {
    res.status(400).json({ error: 'Please enter a valid administrator email address.' });
    return;
  }
  if (password.length < 8) {
    res.status(400).json({ error: 'Administrator password must be at least 8 characters.' });
    return;
  }

  try {
    const created = runInTransaction(() => {
      const existingAdmin = db
        .prepare("SELECT id FROM users WHERE role = 'admin' LIMIT 1")
        .get() as { id: string } | undefined;
      if (existingAdmin) {
        throw new Error('ADMIN_ALREADY_CLAIMED');
      }

      const existingEmail = db
        .prepare('SELECT id FROM users WHERE email = ?')
        .get(email) as { id: string } | undefined;
      if (existingEmail) {
        throw new Error('EMAIL_IN_USE');
      }

      const adminId = crypto.randomUUID();
      const now = new Date().toISOString();
      const passwordHash = hashPassword(password);

      db.prepare(`
        INSERT INTO users (id, email, full_name, password_hash, role, phone, country, status, created_at)
        VALUES (?, ?, ?, ?, 'admin', '', 'Sweden', 'active', ?)
      `).run(adminId, email, fullName, passwordHash, now);

      db.prepare(`
        INSERT INTO admin_activity_logs (
          id, admin_user_id, admin_email, action_type, target_user_id, target_account_id,
          amount_cents, description, metadata_json, created_at
        ) VALUES (?, ?, ?, 'ADMIN_INITIAL_SETUP', ?, NULL, NULL, 'Initial administrator account claimed via secure setup', '{}', ?)
      `).run(crypto.randomUUID(), adminId, email, adminId, now);

      return { id: adminId, email, fullName, role: 'admin' as const, status: 'active' as const };
    });

    const token = signAuthToken(created.id, 'admin', created.email);
    res.status(201).json({ token, user: created });
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (message === 'ADMIN_ALREADY_CLAIMED') {
      res.status(409).json({ error: 'An administrator account has already been configured.' });
      return;
    }
    if (message === 'EMAIL_IN_USE') {
      res.status(409).json({ error: 'That email address is already registered to a customer account.' });
      return;
    }
    res.status(500).json({ error: 'Could not initialize administrator account.' });
  }
});

authRouter.post('/admin-login', (req, res) => {
  const emailInput = cleanText(req.body?.email, 160).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const envPasscode = process.env.NORDEN_ADMIN_PASSCODE?.trim();

  if (!password) {
    res.status(400).json({ error: 'Administrator password is required.' });
    return;
  }

  if (envPasscode) {
    if (!verifyConstantString(password, envPasscode)) {
      res.status(401).json({ error: 'Invalid administrator credentials.' });
      return;
    }

    let adminUser = db
      .prepare("SELECT id, email, full_name, status FROM users WHERE role = 'admin' LIMIT 1")
      .get() as { id: string; email: string; full_name: string; status: 'active' | 'suspended' } | undefined;

    if (!adminUser) {
      const adminId = crypto.randomUUID();
      const now = new Date().toISOString();
      const adminEmail = isValidEmail(emailInput) ? emailInput : 'admin@nordenbank.local';
      db.prepare(`
        INSERT INTO users (id, email, full_name, password_hash, role, phone, country, status, created_at)
        VALUES (?, ?, 'Norden Bank Administrator', '!env_managed', 'admin', '', 'Sweden', 'active', ?)
      `).run(adminId, adminEmail, now);
      adminUser = {
        id: adminId,
        email: adminEmail,
        full_name: 'Norden Bank Administrator',
        status: 'active',
      };
    }

    const token = signAuthToken(adminUser.id, 'admin', adminUser.email);
    res.json({
      token,
      user: {
        id: adminUser.id,
        email: adminUser.email,
        fullName: adminUser.full_name,
        role: 'admin',
        status: adminUser.status,
      },
    });
    return;
  }

  if (!isValidEmail(emailInput)) {
    res.status(400).json({ error: 'Administrator email address is required.' });
    return;
  }

  const adminUser = db
    .prepare("SELECT id, email, full_name, password_hash, status FROM users WHERE email = ? AND role = 'admin'")
    .get(emailInput) as
    | { id: string; email: string; full_name: string; password_hash: string; status: 'active' | 'suspended' }
    | undefined;

  if (!adminUser || !verifyPassword(password, adminUser.password_hash)) {
    res.status(401).json({ error: 'Invalid administrator email or password.' });
    return;
  }

  const token = signAuthToken(adminUser.id, 'admin', adminUser.email);
  res.json({
    token,
    user: {
      id: adminUser.id,
      email: adminUser.email,
      fullName: adminUser.full_name,
      role: 'admin',
      status: adminUser.status,
    },
  });
});

authRouter.post('/register', (req, res) => {
  const fullName = cleanText(req.body?.fullName, 100);
  const email = cleanText(req.body?.email, 160).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const phone = cleanText(req.body?.phone, 32);
  const country = cleanText(req.body?.country, 64) || 'Sweden';

  if (fullName.length < 2) {
    res.status(400).json({ error: 'Full name must be at least 2 characters.' });
    return;
  }
  if (!isValidEmail(email)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters.' });
    return;
  }

  try {
    const created = runInTransaction(() => {
      const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email) as { id: string } | undefined;
      if (existing) {
        throw new Error('EMAIL_EXISTS');
      }

      const now = new Date().toISOString();
      const userId = crypto.randomUUID();
      const accountId = crypto.randomUUID();
      const startingCents = getDefaultStartingBalanceCents();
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
      `).run(accountId, userId, accountNumber, iban, startingCents, startingCents, now);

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

      if (startingCents > 0) {
        db.prepare(`
          INSERT INTO transactions (
            id, reference_code, idempotency_key, account_id, counterparty_account_id,
            counterparty_name, counterparty_account_number, type, direction, amount_cents,
            balance_after_cents, description, payment_reference, status, failure_reason,
            actor_user_id, actor_role, created_at
          ) VALUES (?, ?, ?, ?, NULL, 'Norden Bank Welcome Credit', 'NB-TREASURY', 'deposit', 'credit', ?, ?, 'Opening virtual account deposit', 'WELCOME-CREDIT', 'completed', '', ?, 'admin', ?)
        `).run(
          crypto.randomUUID(),
          generateReferenceCode('DEP'),
          `welcome-${userId}`,
          accountId,
          startingCents,
          startingCents,
          userId,
          now,
        );
      }

      db.prepare(`
        INSERT INTO notifications (id, user_id, title, message, category, is_read, created_at)
        VALUES (?, ?, 'Welcome to Norden Bank', ?, 'security', 0, ?)
      `).run(
        crypto.randomUUID(),
        userId,
        `Your simulated USD account ${accountNumber} is active with an opening virtual balance of $${(startingCents / 100).toFixed(2)}.`,
        now,
      );

      return { id: userId, email, fullName, role: 'customer' as const, status: 'active' as const };
    });

    const token = signAuthToken(created.id, 'customer', created.email);
    res.status(201).json({ token, user: created });
  } catch (err) {
    if (err instanceof Error && err.message === 'EMAIL_EXISTS') {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }
    res.status(500).json({ error: 'Unable to complete account registration.' });
  }
});

authRouter.post('/login', (req, res) => {
  const email = cleanText(req.body?.email, 160).toLowerCase();
  const password = typeof req.body?.password === 'string' ? req.body.password : '';

  if (!isValidEmail(email) || !password) {
    res.status(400).json({ error: 'Email and password are required.' });
    return;
  }

  const user = db
    .prepare("SELECT id, email, full_name, password_hash, role, status FROM users WHERE email = ? AND role = 'customer'")
    .get(email) as
    | { id: string; email: string; full_name: string; password_hash: string; role: 'customer'; status: 'active' | 'suspended' }
    | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }

  const token = signAuthToken(user.id, 'customer', user.email);
  res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
      status: user.status,
    },
  });
});

authRouter.get('/me', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json({
    user: {
      id: req.auth!.userId,
      email: req.auth!.email,
      fullName: req.auth!.fullName,
      role: req.auth!.role,
      status: req.auth!.status,
    },
  });
});
