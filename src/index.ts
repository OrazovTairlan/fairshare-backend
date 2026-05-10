import { app } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { checkDbConnection } from './config/db';
import { checkRedisConnection } from './config/redis';

// Start workers (email + balance queue processors)
import './workers/email.worker';

async function bootstrap() {
  logger.info('Starting FairShare API...');

  // Verify database connection
  try {
    await checkDbConnection();
    logger.info('PostgreSQL connected');
  } catch (err) {
    logger.fatal({ err }, 'Cannot connect to PostgreSQL. Exiting.');
    process.exit(1);
  }

  // Verify Redis connection
  try {
    await checkRedisConnection();
    logger.info('Redis connected');
  } catch (err) {
    logger.fatal({ err }, 'Cannot connect to Redis. Exiting.');
    process.exit(1);
  }

  const server = app.listen(env.PORT, () => {
    logger.info(`FairShare API running on http://localhost:${env.PORT}`);
    logger.info(`Health check: http://localhost:${env.PORT}/health`);
    logger.info(`Environment: ${env.NODE_ENV}`);
    if (!env.RESEND_API_KEY) {
      logger.warn('RESEND_API_KEY not set — emails will be logged to console (dev mode)');
    }
  });

  // Graceful shutdown
  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}. Shutting down gracefully...`);
    server.close(() => {
      logger.info('HTTP server closed');
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000); // force exit after 10s
  };

  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('uncaughtException', (err) => {
    logger.fatal({ err }, 'Uncaught exception');
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    logger.fatal({ reason }, 'Unhandled promise rejection');
    process.exit(1);
  });
}

bootstrap();
