import Redis from 'ioredis';
import { env } from './env';
import { logger } from './logger';

export const redis = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null, // required by Bull
  enableReadyCheck: false,    // required by Bull
  lazyConnect: true,
});

redis.on('connect', () => logger.info('Redis connected'));
redis.on('error', (err) => logger.error({ err }, 'Redis error'));

export async function checkRedisConnection(): Promise<void> {
  await redis.connect();
  await redis.ping();
}
