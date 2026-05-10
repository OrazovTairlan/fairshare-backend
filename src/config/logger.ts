// src/config/logger.ts
import pino from 'pino';
import { env } from './env';

export const logger = pino({
    level: env.isDev() ? 'debug' : 'info',
});