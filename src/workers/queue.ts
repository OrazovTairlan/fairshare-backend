import Bull from 'bull';
import { env } from '../config/env';
import { EmailJobData, BalanceRecomputeJobData } from '../types';

const DEFAULT_BULL_OPTS = {
  defaultJobOptions: {
    attempts: 3,
    removeOnComplete: 50,
    removeOnFail: 100,
  },
};

// Email notifications queue
export const emailQueue = new Bull<EmailJobData>(
  'fairshare:email',
  env.REDIS_URL,
  {
    ...DEFAULT_BULL_OPTS,
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'exponential', delay: 5000 },
      removeOnComplete: 50,
      removeOnFail: 100,
    },
  }
);

// Balance recompute queue (async after expense writes)
export const balanceQueue = new Bull<BalanceRecomputeJobData>(
  'fairshare:balance',
  env.REDIS_URL,
  {
    defaultJobOptions: {
      attempts: 3,
      backoff: { type: 'fixed', delay: 1000 },
      removeOnComplete: 20,
      removeOnFail: 50,
    },
  }
);
