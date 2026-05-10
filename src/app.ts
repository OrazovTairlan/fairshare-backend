import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import { env } from './config/env';
import { logger } from './config/logger';
import { apiLimiter } from './middleware/rateLimit';
import { errorHandler } from './middleware/errorHandler';
import { authRouter, groupRouter, expenseRouter, settlementRouter } from './routes/index';

const app = express();

// ─── Security headers ────────────────────────────────────────────────────────
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// ─── CORS — only allow requests from the configured frontend URL ──────────────
app.use(cors({
  origin: env.FRONTEND_URL,
  credentials: true,            // required for cookies
  methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Idempotency-Key'],
}));

// ─── Body parsing ────────────────────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

// ─── Cookie parsing (HTTP-only JWT) ──────────────────────────────────────────
app.use(cookieParser());

// ─── Request logging ─────────────────────────────────────────────────────────
app.use(pinoHttp({ logger }));

// ─── Global rate limit ───────────────────────────────────────────────────────
app.use('/api/v1', apiLimiter);

// ─── Health check (no auth required) ─────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── API routes ───────────────────────────────────────────────────────────────
app.use('/api/v1/auth', authRouter);
app.use('/api/v1/groups', groupRouter);

// Expenses and settlements are nested under groups
app.use('/api/v1/groups/:id/expenses',   expenseRouter);
app.use('/api/v1/groups/:id/settlements', settlementRouter);

// ─── 404 handler ─────────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Route not found' } });
});

// ─── Global error handler (must be last) ────────────────────────────────────
app.use(errorHandler);

export { app };
