import crypto from 'crypto';
import { db } from '../config/db';
import { Group, GroupMember, Invitation, User } from '../types';
import { Errors } from '../middleware/errorHandler';
import { emailQueue } from '../workers/queue';
import { env } from '../config/env';
import { logger } from '../config/logger';

export class GroupService {
    static async getUserGroups(userId: string) {
        const rows = await db.raw(
            `
      SELECT
        g.id, g.name, g.description, g.currency,
        g.created_by, g.created_at, gm.role,
        COALESCE(bc.balance, 0)::float AS my_balance
      FROM groups g
      JOIN group_members gm ON gm.group_id = g.id AND gm.user_id = ?
      LEFT JOIN balance_cache bc ON bc.group_id = g.id AND bc.user_id = ?
      WHERE g.is_archived = false
      ORDER BY g.created_at DESC
      `,
            [userId, userId]
        );
        return rows.rows as Array<{
            id: string; name: string; description: string | null;
            currency: string; created_by: string; created_at: Date;
            role: string; my_balance: number;
        }>;
    }


    static async getUserTotalBalance(userId: string): Promise<number> {
        const result = await db.raw(
            `
      SELECT COALESCE(SUM(bc.balance), 0)::float AS total
      FROM balance_cache bc
      JOIN groups g ON g.id = bc.group_id
      WHERE bc.user_id = ? AND g.is_archived = false
      `,
            [userId]
        );
        return parseFloat(result.rows[0]?.total ?? '0');
    }

  static async createGroup(userId: string, data: { name: string; description?: string; currency: string }) {
    const [group] = await db.transaction(async (trx) => {
      const [newGroup] = await trx<Group>('groups')
        .insert({ name: data.name, description: data.description, currency: data.currency, created_by: userId })
        .returning('*');

      // Creator is automatically an admin member
      await trx<GroupMember>('group_members').insert({
        group_id: newGroup.id,
        user_id: userId,
        role: 'admin',
      });

      await trx('audit_log').insert({
        group_id: newGroup.id,
        user_id: userId,
        action: 'group.created',
        entity_type: 'group',
        entity_id: newGroup.id,
        metadata: { name: newGroup.name },
      });

      return [newGroup];
    });

    return group;
  }

  static async getGroup(groupId: string, userId: string) {
    const group = await db<Group>('groups').where({ id: groupId, is_archived: false }).first();
    if (!group) throw Errors.notFound('Group');

    const members = await db('group_members as gm')
      .join('users as u', 'u.id', 'gm.user_id')
      .where('gm.group_id', groupId)
      .select('u.id', 'u.name', 'u.email', 'u.avatar_url', 'gm.role', 'gm.joined_at');

    return { ...group, members };
  }

  static async updateGroup(groupId: string, data: Partial<{ name: string; description: string; currency: string }>) {
    const [updated] = await db<Group>('groups')
      .where({ id: groupId })
      .update({ ...data, updated_at: new Date() })
      .returning('*');
    if (!updated) throw Errors.notFound('Group');
    return updated;
  }

  static async archiveGroup(groupId: string) {
    await db<Group>('groups').where({ id: groupId }).update({ is_archived: true, updated_at: new Date() });
  }

  static async inviteMember(groupId: string, invitedByUserId: string, email: string) {
    const group = await db<Group>('groups').where({ id: groupId }).first();
    if (!group) throw Errors.notFound('Group');

    // Check if user already a member (by email)
    const existingUser = await db<User>('users').where({ email: email.toLowerCase() }).first();
    if (existingUser) {
      const alreadyMember = await db<GroupMember>('group_members')
        .where({ group_id: groupId, user_id: existingUser.id })
        .first();
      if (alreadyMember) {
        throw Errors.conflict('ALREADY_MEMBER', 'This user is already a member of the group');
      }
    }

    // Check member limit (MVP: 20 groups per user - we check this on join, not invite)
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    await db<Invitation>('invitations').insert({
      group_id: groupId,
      invited_by: invitedByUserId,
      email: email.toLowerCase(),
      token,
      expires_at: expiresAt,
    });

    const inviter = await db<User>('users').where({ id: invitedByUserId }).first();
    const inviteLink = `${env.FRONTEND_URL}/invite/${token}`;

    // Queue invitation email
    await emailQueue.add({
      to: email,
      subject: `${inviter!.name} invited you to join "${group.name}" on FairShare`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 480px; margin: 0 auto;">
          <h2 style="color:#1F4E79;">FairShare</h2>
          <p>Hi there,</p>
          <p><strong>${inviter!.name}</strong> invited you to join the group <strong>"${group.name}"</strong> on FairShare — a shared expense tracker.</p>
          <p><a href="${inviteLink}" style="background:#2E75B6;color:#fff;padding:10px 20px;border-radius:4px;text-decoration:none;">Accept Invitation</a></p>
          <p style="color:#888;font-size:12px;">This invitation expires in 7 days.</p>
        </div>
      `,
      text: `${inviter!.name} invited you to join "${group.name}" on FairShare. Accept: ${inviteLink}`,
    });

    logger.info({ msg: 'Invitation sent', groupId, email });
    return { token, email, expires_at: expiresAt };
  }

  static async acceptInvitation(token: string, userId: string) {
    const invitation = await db<Invitation>('invitations')
      .where({ token, status: 'pending' })
      .where('expires_at', '>', new Date())
      .first();

    if (!invitation) {
      throw Errors.badRequest('INVALID_INVITATION', 'Invitation is invalid, expired, or already used');
    }

    // Check group member limit (MVP: 20 groups per user)
    const groupCount = await db('group_members').where({ user_id: userId }).count('id as count').first();
    if (parseInt(String(groupCount?.count ?? 0)) >= 20) {
      throw Errors.badRequest('GROUP_LIMIT', 'You can be a member of at most 20 groups');
    }

    await db.transaction(async (trx) => {
      await trx<GroupMember>('group_members').insert({
        group_id: invitation.group_id,
        user_id: userId,
        role: 'member',
      });
      await trx<Invitation>('invitations').where({ id: invitation.id }).update({ status: 'accepted' });
      await trx('audit_log').insert({
        group_id: invitation.group_id,
        user_id: userId,
        action: 'member.joined',
        entity_type: 'group_members',
        metadata: { via: 'invitation' },
      });
    });
  }

  static async removeMember(groupId: string, targetUserId: string) {
    // Check target has zero balance before removing
    const balanceRow = await db('balance_cache')
      .where({ group_id: groupId, user_id: targetUserId })
      .first();

    if (balanceRow && Math.abs(parseFloat(balanceRow.balance)) > 0.01) {
      throw Errors.badRequest(
        'NON_ZERO_BALANCE',
        'Cannot remove a member with a non-zero balance. Settle all debts first.'
      );
    }

    const deleted = await db<GroupMember>('group_members')
      .where({ group_id: groupId, user_id: targetUserId })
      .delete();

    if (!deleted) throw Errors.notFound('Group member');
  }
}
