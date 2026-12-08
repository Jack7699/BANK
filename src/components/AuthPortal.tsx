import { AlertCircle, ArrowRight, CheckCircle2, Landmark, Lock, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch, setSessionToken } from '../lib/api';
import type { AuthUser } from '../types/banking';

interface AuthPortalProps {
  onAuthenticated: (user: AuthUser) => void;
}

type AuthTab = 'login' | 'register' | 'admin';

export function AuthPortal({ onAuthenticated }: AuthPortalProps) {
  const [tab, setTab] = useState<AuthTab>('login');
  const [adminClaimed, setAdminClaimed] = useState<boolean | null>(null);
  const [envPasscodeActive, setEnvPasscodeActive] = useState(false);

  // Customer Login
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Customer Register
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regCountry, setRegCountry] = useState('Sweden');

  // Admin Login / Initial Claim
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminConfirmPassword, setAdminConfirmPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    apiFetch<{ adminClaimed: boolean; envPasscodeActive: boolean }>('/api/auth/admin-status')
      .then((res) => {
        if (active) {
          setAdminClaimed(res.adminClaimed);
          setEnvPasscodeActive(res.envPasscodeActive);
        }
      })
      .catch(() => {
        if (active) {
          setAdminClaimed(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const switchTab = (next: AuthTab) => {
    setTab(next);
    setError('');
    setNotice('');
  };

  const handleCustomerLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: loginEmail, password: loginPassword }),
      });
      setSessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegister = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          fullName: regName,
          email: regEmail,
          password: regPassword,
          phone: regPhone,
          country: regCountry,
        }),
      });
      setSessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create account.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminSetup = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (adminPassword !== adminConfirmPassword) {
      setError('Administrator passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/admin-setup', {
        method: 'POST',
        body: JSON.stringify({
          fullName: adminName,
          email: adminEmail,
          password: adminPassword,
        }),
      });
      setAdminClaimed(true);
      setSessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to configure administrator.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/admin-login', {
        method: 'POST',
        body: JSON.stringify({
          email: adminEmail,
          password: adminPassword,
        }),
      });
      setSessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid administrator credentials.');
    } finally {
      setSubmitting(false);
    }
  };

  const needsInitialAdminSetup = adminClaimed === false && !envPasscodeActive;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-8 px-6 py-4">
          <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0A1628] text-white">
              <Landmark className="h-4 w-4" />
            </span>
            <span className="text-base font-bold tracking-tight text-[#0A1628]">NORDEN BANK</span>
          </div>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => switchTab('login')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Personal Banking
            </button>
            <button
              type="button"
              onClick={() => switchTab('register')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Open Account
            </button>
            <button
              type="button"
              onClick={() => switchTab('admin')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Bank Administration
            </button>
          </nav>
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => switchTab(tab === 'register' ? 'login' : 'register')}
              className="rounded-lg bg-[#0A1628] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#13294B] whitespace-nowrap shrink-0"
            >
              {tab === 'register' ? 'Sign In' : 'Open Account'}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto grid w-full max-w-6xl flex-1 grid-cols-1 lg:grid-cols-12 items-stretch gap-8 px-6 py-10">
        {/* Editorial Nordic Navy Left Panel */}
        <section className="lg:col-span-6 flex flex-col justify-between rounded-2xl bg-[#0A1628] p-8 md:p-10 text-white">
          <div className="space-y-6">
            <p className="text-xs font-medium text-blue-300">
              European Digital Banking Simulation · Virtual USD Ledger
            </p>
            <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-balance leading-tight">
              Banking Without Boundaries.
            </h1>
            <p className="max-w-lg text-sm md:text-base leading-relaxed text-slate-300">
              Operate a complete European digital banking environment with instant customer accounts,
              virtual debit cards, atomic peer-to-peer transfers, bill settlements, and a full
              administrative control ledger.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-white/10">
              <div>
                <p className="text-xs text-slate-400">Customer Experience</p>
                <p className="mt-1 text-sm font-medium text-white">
                  Instant USD payments, recipient directory transfers, and bill settlement
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-400">Bank Administration</p>
                <p className="mt-1 text-sm font-medium text-white">
                  Full ledger control, balance adjustments, bill issuance, and audit trail
                </p>
              </div>
            </div>
          </div>

          <div className="mt-8 border-t border-white/10 pt-5 space-y-2">
            <div className="flex items-center gap-2 text-xs font-medium text-blue-200">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>Private Simulated Banking Environment</span>
            </div>
            <p className="text-xs leading-relaxed text-slate-400">
              All account balances, virtual cards, and transfers represent simulated virtual USD funds.
              Norden Bank does not connect to real payment networks or act as a licensed financial institution.
            </p>
          </div>
        </section>

        {/* Right Interactive Access Form */}
        <section className="lg:col-span-6 flex flex-col justify-center rounded-2xl border border-slate-200 bg-white p-8 md:p-10">
          <div className="mb-6 flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => switchTab('login')}
              className={`flex-1 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'login'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Customer Sign In
            </button>
            <button
              type="button"
              onClick={() => switchTab('register')}
              className={`flex-1 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'register'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Open Account
            </button>
            <button
              type="button"
              onClick={() => switchTab('admin')}
              className={`flex-1 rounded-md px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                tab === 'admin'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Administrator
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mb-5 flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-xs text-red-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-xs text-emerald-700">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {tab === 'login' && (
            <form onSubmit={handleCustomerLogin} className="space-y-4">
              <div>
                <h2 className="text-xl font-semibold text-slate-900">Sign in to your account</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Access your Norden Bank simulated USD balance, virtual card, and transfers.
                </p>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700" htmlFor="login-email">
                  Email Address
                </label>
                <input
                  id="login-email"
                  type="email"
                  required
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700" htmlFor="login-password">
                  Password
                </label>
                <input
                  id="login-password"
                  type="password"
                  required
                  value={loginPassword}
                  onChange={(e) => setLoginPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
              >
                <span>{submitting ? 'Signing in...' : 'Sign In'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>

              <p className="pt-2 text-center text-xs text-slate-500">
                New to Norden Bank?{' '}
                <button
                  type="button"
                  onClick={() => switchTab('register')}
                  className="font-medium text-blue-700 hover:underline"
                >
                  Open a simulated customer account
                </button>
              </p>
            </form>
          )}

          {tab === 'register' && (
            <form onSubmit={handleRegister} className="space-y-4">
              <div>
                <h2 className="text-xl font-semibold text-slate-900">Open a Norden Bank account</h2>
                <p className="mt-1 text-sm text-slate-500">
                  Receive an individual account number, Nordic IBAN, and virtual debit card immediately.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="reg-name">
                    Full Legal Name
                  </label>
                  <input
                    id="reg-name"
                    type="text"
                    required
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    placeholder="Erik Lindholm"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="reg-country">
                    Country
                  </label>
                  <select
                    id="reg-country"
                    value={regCountry}
                    onChange={(e) => setRegCountry(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                  >
                    <option value="Sweden">Sweden</option>
                    <option value="Norway">Norway</option>
                    <option value="Denmark">Denmark</option>
                    <option value="Finland">Finland</option>
                    <option value="Germany">Germany</option>
                    <option value="Netherlands">Netherlands</option>
                    <option value="United Kingdom">United Kingdom</option>
                    <option value="United States">United States</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="reg-email">
                    Email Address
                  </label>
                  <input
                    id="reg-email"
                    type="email"
                    required
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    placeholder="erik@example.com"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="reg-phone">
                    Phone Number
                  </label>
                  <input
                    id="reg-phone"
                    type="tel"
                    value={regPhone}
                    onChange={(e) => setRegPhone(e.target.value)}
                    placeholder="+46 70 123 4567"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700" htmlFor="reg-password">
                  Password (min. 6 characters)
                </label>
                <input
                  id="reg-password"
                  type="password"
                  required
                  minLength={6}
                  value={regPassword}
                  onChange={(e) => setRegPassword(e.target.value)}
                  placeholder="Create a secure password"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:opacity-60"
              >
                <span>{submitting ? 'Creating Account...' : 'Open Simulated Account'}</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </form>
          )}

          {tab === 'admin' && (
            needsInitialAdminSetup ? (
              <form onSubmit={handleAdminSetup} className="space-y-4">
                <div className="flex items-start gap-3 rounded-lg border border-blue-200 bg-blue-50/60 p-3.5">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" />
                  <div>
                    <p className="text-xs font-semibold text-slate-900">
                      Initial Administrator Setup
                    </p>
                    <p className="mt-0.5 text-xs text-slate-600">
                      No administrator credentials have been configured yet. Claim the primary bank
                      administrator account below. This one-time setup locks automatically once completed.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="setup-admin-name">
                    Administrator Name
                  </label>
                  <input
                    id="setup-admin-name"
                    type="text"
                    required
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    placeholder="Chief Operations Officer"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="setup-admin-email">
                    Administrator Email
                  </label>
                  <input
                    id="setup-admin-email"
                    type="email"
                    required
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="admin@nordenbank.eu"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700" htmlFor="setup-admin-pass">
                      Password (min. 8 chars)
                    </label>
                    <input
                      id="setup-admin-pass"
                      type="password"
                      required
                      minLength={8}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder="Set admin password"
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700" htmlFor="setup-admin-confirm">
                      Confirm Password
                    </label>
                    <input
                      id="setup-admin-confirm"
                      type="password"
                      required
                      minLength={8}
                      value={adminConfirmPassword}
                      onChange={(e) => setAdminConfirmPassword(e.target.value)}
                      placeholder="Repeat password"
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0A1628] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#13294B] disabled:opacity-60"
                >
                  <span>{submitting ? 'Provisioning Admin...' : 'Claim Administrator Access'}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>
            ) : (
              <form onSubmit={handleAdminLogin} className="space-y-4">
                <div>
                  <h2 className="text-xl font-semibold text-slate-900">Administrator Console</h2>
                  <p className="mt-1 text-sm text-slate-500">
                    Protected bank governance portal. Sign in with your administrator credentials.
                  </p>
                </div>

                {!envPasscodeActive && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700" htmlFor="admin-email">
                      Administrator Email
                    </label>
                    <input
                      id="admin-email"
                      type="email"
                      required
                      value={adminEmail}
                      onChange={(e) => setAdminEmail(e.target.value)}
                      placeholder="admin@nordenbank.eu"
                      className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-700" htmlFor="admin-password">
                    {envPasscodeActive ? 'Administrator Passcode' : 'Password'}
                  </label>
                  <input
                    id="admin-password"
                    type="password"
                    required
                    value={adminPassword}
                    onChange={(e) => setAdminPassword(e.target.value)}
                    placeholder="Enter administrator password"
                    className="mt-1.5 w-full rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0A1628] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#13294B] disabled:opacity-60"
                >
                  <span>{submitting ? 'Verifying...' : 'Sign In to Admin Panel'}</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>
            )
          )}
        </section>
      </main>

      <footer className="border-t border-slate-200 bg-white py-4">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-6 text-xs text-slate-500">
          <span>Norden Bank · Simulated European Digital Banking Platform</span>
          <span>All balances and transactions are simulated virtual USD funds</span>
        </div>
      </footer>
    </div>
  );
}
