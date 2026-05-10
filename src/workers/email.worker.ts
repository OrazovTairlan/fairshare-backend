import { Job } from 'bull';
import { Resend } from 'resend';
import { emailQueue } from './queue';
import { balanceQueue } from './queue';
import { EmailJobData, BalanceRecomputeJobData } from '../types';
import { env } from '../config/env';
import { logger } from '../config/logger';
import { BalanceService } from '../services/balance.service';

const resend = env.RESEND_API_KEY ? new Resend(env.RESEND_API_KEY) : null;

// ─── Process email jobs ────────────────────────────────────────────────────────
emailQueue.process(async (job: Job<EmailJobData>) => {
  const { to, subject, html, text } = job.data;

  if (!resend) {
    // Development mode — log email to console instead of sending
    logger.info({
      msg: '📧 [DEV] Email not sent (no RESEND_API_KEY)',
      to,
      subject,
      text: text ?? html.replace(/<[^>]+>/g, '').slice(0, 200),
    });
    return { skipped: true, reason: 'no_resend_key' };
  }

  const result = await resend.emails.send({
    from: env.EMAIL_FROM,
    to,
    subject,
    html,
    ...(text && { text }),
  });

  logger.info({ msg: 'Email sent', to, subject, id: result.data?.id });
  return result;
});

emailQueue.on('failed', (job: Job<EmailJobData>, err: Error) => {
  logger.error({ msg: 'Email job failed', jobId: job.id, to: job.data.to, err: err.message });
});

// ─── Process balance recompute jobs ──────────────────────────────────────────
balanceQueue.process(async (job: Job<BalanceRecomputeJobData>) => {
  const { groupId } = job.data;
  await BalanceService.recomputeCache(groupId);
  logger.debug({ msg: 'Balance cache recomputed', groupId });
});

balanceQueue.on('failed', (job: Job<BalanceRecomputeJobData>, err: Error) => {
  logger.error({ msg: 'Balance recompute failed', groupId: job.data.groupId, err: err.message });
});

logger.info('Workers started: email, balance');

// ─── Email template helpers ───────────────────────────────────────────────────
export function buildExpenseEmail(opts: {
  recipientName: string;
  payerName: string;
  groupName: string;
  expenseTitle: string;
  yourShare: number;
  currency: string;
  groupLink: string;
}): EmailJobData {
  const { recipientName, payerName, groupName, expenseTitle, yourShare, currency, groupLink } = opts;
  const symbol = currency === 'KZT' ? '₸' : currency;
  return {
    to: '', // caller fills this in
    subject: `${payerName} added an expense in ${groupName}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto;">
        <h2 style="color:#1F4E79;">FairShare</h2>
        <p>Hi ${recipientName},</p>
        <p><strong>${payerName}</strong> added <strong>"${expenseTitle}"</strong> in <strong>${groupName}</strong>.</p>
        <p>Your share: <strong>${symbol}${yourShare.toLocaleString()}</strong></p>
        <p><a href="${groupLink}" style="background:#2E75B6;color:#fff;padding:10px 20px;border-radius:4px;text-decoration:none;">View Group</a></p>
        <p style="color:#888;font-size:12px;">You can disable these notifications in FairShare settings.</p>
      </div>
    `,
    text: `${payerName} added "${expenseTitle}" in ${groupName}. Your share: ${symbol}${yourShare.toLocaleString()}. View: ${groupLink}`,
  };
}

export function buildSettlementEmail(opts: {
  recipientName: string;
  payerName: string;
  groupName: string;
  amount: number;
  currency: string;
  groupLink: string;
  isReceiver: boolean;
}): EmailJobData {
  const { recipientName, payerName, groupName, amount, currency, groupLink, isReceiver } = opts;
  const symbol = currency === 'KZT' ? '₸' : currency;
  const action = isReceiver
    ? `${payerName} recorded a payment of ${symbol}${amount.toLocaleString()} to you`
    : `You recorded a payment of ${symbol}${amount.toLocaleString()} to ${payerName}`;
  return {
    to: '',
    subject: `Settlement recorded in ${groupName}`,
    html: `
      <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto;">
        <h2 style="color:#1F4E79;">FairShare</h2>
        <p>Hi ${recipientName},</p>
        <p>${action} in <strong>${groupName}</strong>.</p>
        <p><a href="${groupLink}" style="background:#2E75B6;color:#fff;padding:10px 20px;border-radius:4px;text-decoration:none;">View Group</a></p>
      </div>
    `,
    text: `${action} in ${groupName}. View: ${groupLink}`,
  };
}
