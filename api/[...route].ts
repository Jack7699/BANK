import type { IncomingMessage, ServerResponse } from 'node:http';
import { createApiApp } from '../server/app.ts';

const app = createApiApp();

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  if (req.url && !req.url.startsWith('/api/')) {
    req.url = req.url === '/api' ? '/api/health' : `/api${req.url.startsWith('/') ? '' : '/'}${req.url}`;
  }
  app(req, res);
}
