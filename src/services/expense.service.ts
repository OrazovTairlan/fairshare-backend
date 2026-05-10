import { db } from '../config/db';
import { Expense, ExpenseSplit, User, GroupMember, AuditLog } from '../types';
import { BalanceService } from './balance.service';
import { Errors } from '../middleware/errorHandler';
import { emailQueue, balanceQueue } from '../workers/queue';
import { buildExpenseEmail } from '../workers/email.worker';
import { env } from '../config/env';
import { logger } from '../config/logger';

const EDIT_WINDOW_DAYS = 30;

export class ExpenseService {
  static async getExpenses(
    groupId: string,
    { page = 1, limit = 20, from, to }: { page?: number; limit?: number; from?: string; to?: string }
  ) {
    const query = db('expenses as e')
      .join('users as u', 'u.id', 'e.paid_by')
      .where('e.group_id', groupId)
      .whereNull('e.deleted_at')
      .select(
        'e.id', 'e.title', 'e.amount', 'e.currency', 'e.category',
        'e.description', 'e.expense_date', 'e.created_at',
        'u.id as payer_id', 'u.name as payer_name', 'u.avatar_url as payer_avatar'
      )
      .orderBy('e.expense_date', 'desc')
      .orderBy('e.created_at', 'desc');

    if (from) query.where('e.expense_date', '>=', from);
    if (to) query.where('e.expense_date', '<=', to);

    const [{ count }] = await db('expenses').where('group_id', groupId).whereNull('deleted_at').count('id as count');
    const total = parseInt(String(count));

    const expenses = await query.offset((page - 1) * limit).limit(limit);

    return {
      data: expenses,
      total,
      page,
      totalPages: Math.ceil(total / limit),
    };
  }

  static async getExpenseById(expenseId: string, groupId: string) {
    const expense = await db('expenses as e')
      .join('users as u', 'u.id', 'e.paid_by')
      .where('e.id', expenseId)
      .where('e.group_id', groupId)
      .whereNull('e.deleted_at')
      .select(
        'e.*',
        'u.id as payer_id', 'u.name as payer_name', 'u.email as payer_email'
      )
      .first();

    if (!expense) throw Errors.notFound('Expense');

    // Load splits with user info
    const splits = await db('expense_splits as es')
      .join('users as u', 'u.id', 'es.user_id')
      .where('es.expense_id', expenseId)
      .select('es.amount', 'u.id as user_id', 'u.name', 'u.email', 'u.avatar_url');

    return { ...expense, splits };
  }

  static async createExpense(
    groupId: string,
    creatorId: string,
    data: {
      title: string;
      amount: number;
      category: string;
      description?: string;
      expense_date: Date;
      paid_by?: string;
      split: { type: string; participants?: string[]; splits?: Array<{ userId: string; amount?: number; percentage?: number }> };
    },
    idempotencyKey?: string
  ) {
    // Verify paid_by is a group member (default to creator)
    const payerId = data.paid_by ?? creatorId;
    const payerMembership = await db<GroupMember>('group_members')
      .where({ group_id: groupId, user_id: payerId })
      .first();
    if (!payerMembership) {
      throw Errors.badRequest('PAYER_NOT_MEMBER', 'The payer must be a member of this group', 'paid_by');
    }

    // Compute splits
    const splitAmounts = BalanceService.computeSplits(data.split, data.amount);

    // Verify all split participants are group members
    const memberIds = await db<GroupMember>('group_members')
      .where({ group_id: groupId })
      .pluck('user_id');
    const memberSet = new Set(memberIds);

    for (const s of splitAmounts) {
      if (!memberSet.has(s.userId)) {
        throw Errors.badRequest('SPLIT_USER_NOT_MEMBER', `User ${s.userId} is not a member of this group`);
      }
    }

    // Verify split amounts sum matches (tolerance 1 cent)
    const splitTotal = splitAmounts.reduce((sum, s) => sum + s.amount, 0);
    if (Math.abs(splitTotal - data.amount) > 0.02) {
      throw Errors.badRequest(
        'SPLIT_AMOUNT_MISMATCH',
        `Split amounts sum to ${splitTotal.toFixed(2)} but expense is ${data.amount.toFixed(2)}`
      );
    }

    const expense = await db.transaction(async (trx) => {
      const [newExpense] = await trx('expenses')
        .insert({
          group_id: groupId,
          paid_by: payerId,
          title: data.title,
          amount: data.amount.toString(),
          category: data.category as string,
          description: data.description,
          expense_date: data.expense_date,
          idempotency_key: idempotencyKey ?? null,
        })
        .returning('*');

      await trx('expense_splits').insert(
        splitAmounts.map((s) => ({
          expense_id: newExpense.id,
          user_id: s.userId,
          amount: s.amount,
        }))
      );

      await trx<AuditLog>('audit_log').insert({
        group_id: groupId,
        user_id: creatorId,
        action: 'expense.created',
        entity_type: 'expense',
        entity_id: newExpense.id,
        metadata: { title: newExpense.title, amount: newExpense.amount },
      });

      return newExpense;
    });

    // Async: recompute balance cache
    await balanceQueue.add({ groupId });

    // Async: send email notifications to affected members (except payer)
    await ExpenseService.notifyExpenseCreated(expense, splitAmounts, groupId, payerId);

    return expense;
  }

  static async updateExpense(expenseId: string, groupId: string, requesterId: string, data: Partial<{
    title: string; amount: number; category: string; description: string; expense_date: Date;
    split: { type: string; participants?: string[]; splits?: Array<{ userId: string; amount?: number; percentage?: number }> };
  }>) {
    const expense = await db<Expense>('expenses')
      .where({ id: expenseId, group_id: groupId, paid_by: requesterId })
      .whereNull('deleted_at')
      .first();

    if (!expense) {
      throw Errors.forbidden('Only the expense payer can edit this expense');
    }

    // Enforce 30-day edit window
    const ageDays = (Date.now() - new Date(expense.created_at).getTime()) / (1000 * 60 * 60 * 24);
    if (ageDays > EDIT_WINDOW_DAYS) {
      throw Errors.forbidden(`Expenses can only be edited within ${EDIT_WINDOW_DAYS} days of creation`);
    }

    const newAmount = data.amount ?? parseFloat(expense.amount);
    const newSplit = data.split;

    await db.transaction(async (trx) => {
      // If split or amount changed, recompute splits
      if (newSplit || data.amount) {
        const splitInput = newSplit ?? { type: 'equal', participants: await trx('expense_splits').where({ expense_id: expenseId }).pluck('user_id') };
        const splitAmounts = BalanceService.computeSplits(splitInput, newAmount);

        await trx('expense_splits').where({ expense_id: expenseId }).delete();
        await trx('expense_splits').insert(
          splitAmounts.map((s) => ({ expense_id: expenseId, user_id: s.userId, amount: s.amount }))
        );
      }

      await trx('expenses')
        .where({ id: expenseId })
        .update({
          ...(data.title && { title: data.title }),
          ...(data.amount && { amount: data.amount }),
          ...(data.category && { category: data.category }),
          ...(data.description !== undefined && { description: data.description }),
          ...(data.expense_date && { expense_date: data.expense_date }),
          updated_at: new Date(),
        });

      await trx('audit_log').insert({
        group_id: groupId,
        user_id: requesterId,
        action: 'expense.updated',
        entity_type: 'expense',
        entity_id: expenseId,
        metadata: { changes: Object.keys(data) },
      });
    });

    await balanceQueue.add({ groupId });
    return db<Expense>('expenses').where({ id: expenseId }).first();
  }

  static async deleteExpense(expenseId: string, groupId: string, requesterId: string) {
    const expense = await db<Expense>('expenses')
      .where({ id: expenseId, group_id: groupId, paid_by: requesterId })
      .whereNull('deleted_at')
      .first();

    if (!expense) throw Errors.forbidden('Only the expense payer can delete this expense');

    const ageDays = (Date.now() - new Date(expense.created_at).getTime()) / (1000 * 60 * 60 * 24);
    if (ageDays > EDIT_WINDOW_DAYS) {
      throw Errors.forbidden(`Expenses can only be deleted within ${EDIT_WINDOW_DAYS} days of creation`);
    }

    await db.transaction(async (trx) => {
      await trx('expenses').where({ id: expenseId }).update({ deleted_at: new Date() });
      await trx('audit_log').insert({
        group_id: groupId,
        user_id: requesterId,
        action: 'expense.deleted',
        entity_type: 'expense',
        entity_id: expenseId,
        metadata: { title: expense.title },
      });
    });

    await balanceQueue.add({ groupId });
  }

  // ─── Private helpers ───────────────────────────────────────────────────────
  private static async notifyExpenseCreated(
    expense: Expense,
    splits: Array<{ userId: string; amount: number }>,
    groupId: string,
    payerId: string
  ) {
    const group = await db('groups').where({ id: groupId }).first();
    const payer = await db<User>('users').where({ id: payerId }).first();
    if (!group || !payer) return;

    for (const split of splits) {
      if (split.userId === payerId) continue; // don't notify the payer

      const member = await db<User>('users')
        .where({ id: split.userId, notifications_enabled: true })
        .first();
      if (!member) continue;

      const email = buildExpenseEmail({
        recipientName: member.name,
        payerName: payer.name,
        groupName: group.name,
        expenseTitle: expense.title,
        yourShare: split.amount,
        currency: group.currency,
        groupLink: `${env.FRONTEND_URL}/groups/${groupId}`,
      });

      await emailQueue.add({ ...email, to: member.email });
    }
  }
}
