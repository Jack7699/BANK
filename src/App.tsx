import { useState } from 'react';
import { AdminDashboard } from './components/AdminDashboard';
import { AuthPortal } from './components/AuthPortal';
import { CustomerDashboard } from './components/CustomerDashboard';
import { setSessionToken } from './lib/api';
import type { AuthUser } from './types/banking';

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);

  const handleLogout = () => {
    setSessionToken(null);
    setUser(null);
  };

  if (!user) {
    return <AuthPortal onAuthenticated={setUser} />;
  }

  if (user.role === 'admin') {
    return <AdminDashboard authUser={user} onLogout={handleLogout} />;
  }

  return <CustomerDashboard authUser={user} onLogout={handleLogout} />;
}
