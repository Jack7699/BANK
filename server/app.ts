import express from 'express';
import { ensureDatabaseInitialized } from './db.ts';
import { adminRouter } from './routes/admin.ts';
import { authRouter } from './routes/auth.ts';
import { customerRouter } from './routes/customer.ts';

export function createApiApp() {
  ensureDatabaseInitialized();

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '1mb' }));

  app.use((_req, _res, next) => {
    ensureDatabaseInitialized();
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'norden-bank' });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/customer', customerRouter);
  app.use('/api/admin', adminRouter);

  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  return app;
}
