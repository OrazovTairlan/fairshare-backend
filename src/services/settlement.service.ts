import { db } from '../config/db';
import { Settlement, User, AuditLog } from '../types';
import { Errors } from '../middleware/errorHandler';
import { emailQueue, balanceQueue } from '../workers/queue';
import { buildSettlementEmail } from '../workers/email.worker';
import { env } from '../config/env';

const SETTLEMENT_EDIT_WINDOW_DAYS = 7;

export class SettlementService {
  static async getSettlements(groupId: string, { page = 1, limit = 20 }: { page?: number; limit?: number }) {
    const [{ count }] = await db('settlements').where({ group_id: groupId }).whereNull('deleted_at').count('id as count');
    const total = parseInt(String(count));

    const settlements = await db('settlements as s')
      .join('users as fu', 'fu.id', 's.from_user')
      .join('users as tu', 'tu.id', 's.to_user')
      .where('s.group_id', groupId)
      .whereNull('s.deleted_at')
      .select(
        's.id', 's.amount', 's.note', 's.created_at',
        'fu.id as from_user_id', 'fu.name as from_user_name',
        'tu.id as to_user_id', 'tu.name as to_user_name'
      )
      .orderBy('s.created_at', 'desc')
      .offset((page - 1) * limit)
      .limit(limit);

    return { data: settlements, total, page, totalPages: Math.ceil(total / limit) };
  }

  static async createSettlement(
    groupId: string,
    fromUserId: string,
    toUserId: string,
    amount: number,
    note?: string
  ) {
    if (fromUserId === toUserId) {
      throw Errors.badRequest('SELF_SETTLEMENT', 'Cannot record a payment to yourself');
    }

    // Both users must be group members
    const [fromMember, toMember] = await Promise.all([
      db('group_members').where({ group_id: groupId, user_id: fromUserId }).first(),
      db('group_members').where({ group_id: groupId, user_id: toUserId }).first(),
    ]);

    if (!fromMember) throw Errors.badRequest('NOT_MEMBER', 'You are not a member of this group');
    if (!toMember) throw Errors.badRequest('RECIPIENT_NOT_MEMBER', 'Recipient is not a member of this group', 'to');

    const settlement = await db.transaction(async (trx) => {
      const [s] = await trx<Settlement>('settlements')
        .insert({ group_id: groupId, from_user: fromUserId, to_user: toUserId, amount: amount.toString(), note: note ?? null })
        .returning('*');

      await trx<AuditLog>('audit_log').insert({
        group_id: groupId,
        user_id: fromUserId,
        action: 'settlement.created',
        entity_type: 'settlement',
        entity_id: s.id,
        metadata: { amount, to_user: toUserId },
      });

      return s;
    });

    // Async: recompute balances
    await balanceQueue.add({ groupId });

    // Async: notify both parties
    await SettlementService.notifySettlement(settlement, groupId);

    return settlement;
  }

  static async deleteSettlement(settlementId: string, groupId: string, requesterId: string) {
    const settlement = await db<Settlement>('settlements')
      .where({ id: settlementId, group_id: groupId, from_user: requesterId })
      .whereNull('deleted_at')
      .first();

    if (!settlement) throw Errors.forbidden('Only the payer can delete this settlement');

    const ageDays = (Date.now() - new Date(settlement.created_at).getTime()) / (1000 * 60 * 60 * 24);
    if (ageDays > SETTLEMENT_EDIT_WINDOW_DAYS) {
      throw Errors.forbidden(`Settlements can only be deleted within ${SETTLEMENT_EDIT_WINDOW_DAYS} days`);
    }

    await db('settlements').where({ id: settlementId }).update({ deleted_at: new Date() });
    await balanceQueue.add({ groupId });
  }

  // ─── Private helpers ───────────────────────────────────────────────────────
  private static async notifySettlement(settlement: Settlement, groupId: string) {
    const group = await db('groups').where({ id: groupId }).first();
    const fromUser = await db<User>('users').where({ id: settlement.from_user }).first();
    const toUser = await db<User>('users').where({ id: settlement.to_user }).first();
    if (!group || !fromUser || !toUser) return;

    const groupLink = `${env.FRONTEND_URL}/groups/${groupId}`;
    const amount = parseFloat(settlement.amount);

    // Notify the receiver
    if (toUser.notifications_enabled) {
      const email = buildSettlementEmail({
        recipientName: toUser.name,
        payerName: fromUser.name,
        groupName: group.name,
        amount,
        currency: group.currency,
        groupLink,
        isReceiver: true,
      });
      await emailQueue.add({ ...email, to: toUser.email });
    }

    // Notify the payer (confirmation)
    if (fromUser.notifications_enabled) {
      const email = buildSettlementEmail({
        recipientName: fromUser.name,
        payerName: toUser.name,
        groupName: group.name,
        amount,
        currency: group.currency,
        groupLink,
        isReceiver: false,
      });
      await emailQueue.add({ ...email, to: fromUser.email });
    }
  }
}

// ─── Activity Feed ────────────────────────────────────────────────────────────

export class ActivityFeedService {
  static async getFeed(
    groupId: string,
    { page = 1, limit = 20, from, to }: { page?: number; limit?: number; from?: string; to?: string }
  ) {
    const query = db('audit_log as al')
      .leftJoin('users as u', 'u.id', 'al.user_id')
      .where('al.group_id', groupId)
      .select(
        'al.id', 'al.action', 'al.entity_type', 'al.entity_id',
        'al.metadata', 'al.created_at',
        'u.id as user_id', 'u.name as user_name', 'u.avatar_url'
      )
      .orderBy('al.created_at', 'desc');

    if (from) query.where('al.created_at', '>=', from);
    if (to) query.where('al.created_at', '<=', to);

    const [{ count }] = await db('audit_log').where({ group_id: groupId }).count('id as count');
    const total = parseInt(String(count));

    const items = await query.offset((page - 1) * limit).limit(limit);

    return { data: items, total, page, totalPages: Math.ceil(total / limit) };
  }
}
