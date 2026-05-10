// src/config/env.ts
import * as dotenv from 'dotenv';
dotenv.config();

function require_env(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required environment variable: ${key}`);
  return val;
}

function optional_env(key: string, fallback = ''): string {
  return process.env[key] ?? fallback;
}

export const env = {
  NODE_ENV: optional_env('NODE_ENV', 'development'),
  PORT: parseInt(optional_env('PORT', '3000'), 10),
  DATABASE_URL: require_env('DATABASE_URL'),
  REDIS_URL: require_env('REDIS_URL'),
  JWT_SECRET: require_env('JWT_SECRET'),
  JWT_ACCESS_EXPIRES_IN: optional_env('JWT_ACCESS_EXPIRES_IN', '15m'),
  JWT_REFRESH_EXPIRES_IN: optional_env('JWT_REFRESH_EXPIRES_IN', '7d'),
  RESEND_API_KEY: optional_env('RESEND_API_KEY'),
  EMAIL_FROM: optional_env('EMAIL_FROM', 'FairShare <noreply@fairshare.app>'),
  FRONTEND_URL: optional_env('FRONTEND_URL', 'http://localhost:5173'),
  GOOGLE_CLIENT_ID: optional_env('GOOGLE_CLIENT_ID'),
  GOOGLE_CLIENT_SECRET: optional_env('GOOGLE_CLIENT_SECRET'),
  isDev: () => process.env.NODE_ENV !== 'production',
  isProd: () => process.env.NODE_ENV === 'production',
};
