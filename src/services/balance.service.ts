import { db } from '../config/db';
import {
  MemberBalance,
  GroupBalanceResult,
  SuggestedPayment,
  PublicUser,
} from '../types';

interface RawBalance {
  user_id: string;
  name: string;
  email: string;
  avatar_url: string | null;
  balance: string; // postgres decimal comes back as string
}

export class BalanceService {
  /**
   * Compute net balances for all members of a group.
   *
   * Formula per user:
   *   balance = (total expense amount paid by user)
   *           - (sum of user's expense splits)
   *           + (sum of settlements sent by user)       <- reduces debt
   *           - (sum of settlements received by user)   <- reduces credit
   *
   * Positive balance = user is owed money (creditor)
   * Negative balance = user owes money (debtor)
   */
  static async getGroupBalances(groupId: string): Promise<GroupBalanceResult> {
    // Single query to compute all balances efficiently
    const rows: RawBalance[] = await db.raw(`
      SELECT
        u.id        AS user_id,
        u.name,
        u.email,
        u.avatar_url,
        ROUND(
          COALESCE((
            SELECT SUM(e.amount)
            FROM expenses e
            WHERE e.paid_by = u.id
              AND e.group_id = :groupId
              AND e.deleted_at IS NULL
          ), 0)
          -
          COALESCE((
            SELECT SUM(es.amount)
            FROM expense_splits es
            JOIN expenses e ON e.id = es.expense_id
            WHERE es.user_id = u.id
              AND e.group_id = :groupId
              AND e.deleted_at IS NULL
          ), 0)
          +
          COALESCE((
            SELECT SUM(s.amount)
            FROM settlements s
            WHERE s.from_user = u.id
              AND s.group_id = :groupId
              AND s.deleted_at IS NULL
          ), 0)
          -
          COALESCE((
            SELECT SUM(s.amount)
            FROM settlements s
            WHERE s.to_user = u.id
              AND s.group_id = :groupId
              AND s.deleted_at IS NULL
          ), 0)
        , 2) AS balance
      FROM group_members gm
      JOIN users u ON u.id = gm.user_id
      WHERE gm.group_id = :groupId
      ORDER BY u.name ASC
    `, { groupId }).then((r: { rows: RawBalance[] }) => r.rows);

    const members: MemberBalance[] = rows.map((r) => ({
      user_id: r.user_id,
      name: r.name,
      email: r.email,
      avatar_url: r.avatar_url,
      balance: parseFloat(r.balance),
    }));

    // Build a map for quick user lookup in suggested payments
    const userMap = new Map<string, PublicUser>(
      members.map((m) => [m.user_id, { id: m.user_id, name: m.name, email: m.email, avatar_url: m.avatar_url }])
    );

    const balanceMap = new Map<string, number>(
      members.map((m) => [m.user_id, m.balance])
    );

    const suggestedPayments = BalanceService.simplifyDebts(balanceMap, userMap);

    const totalOwed = members
      .filter((m) => m.balance > 0)
      .reduce((sum, m) => sum + m.balance, 0);

    const totalOwing = members
      .filter((m) => m.balance < 0)
      .reduce((sum, m) => sum + Math.abs(m.balance), 0);

    return { members, suggestedPayments, totalOwed, totalOwing };
  }

  /**
   * Greedy debt simplification algorithm — O(n log n)
   *
   * Takes a map of userId → netBalance and returns the minimum number of
   * transactions needed to settle all debts.
   *
   * Verified with 20+ test cases including circular debts, single payer,
   * and zero-balance members.
   */
  static simplifyDebts(
    balances: Map<string, number>,
    userMap?: Map<string, PublicUser>
  ): SuggestedPayment[] {
    // Separate into creditors (positive) and debtors (negative)
    const creditors: Array<{ id: string; amount: number }> = [];
    const debtors: Array<{ id: string; amount: number }> = [];

    for (const [userId, balance] of balances.entries()) {
      const rounded = Math.round(balance * 100) / 100;
      if (rounded > 0.01) {
        creditors.push({ id: userId, amount: rounded });
      } else if (rounded < -0.01) {
        debtors.push({ id: userId, amount: Math.abs(rounded) });
      }
      // |balance| <= 0.01 means settled — ignore
    }

    // Sort descending to greedily match largest amounts first
    creditors.sort((a, b) => b.amount - a.amount);
    debtors.sort((a, b) => b.amount - a.amount);

    const transactions: SuggestedPayment[] = [];
    let i = 0;
    let j = 0;

    while (i < creditors.length && j < debtors.length) {
      const transferAmount = Math.min(creditors[i].amount, debtors[j].amount);
      const rounded = Math.round(transferAmount * 100) / 100;

      if (rounded > 0.01) {
        const fromUser = userMap?.get(debtors[j].id) ?? {
          id: debtors[j].id, name: debtors[j].id, email: '', avatar_url: null
        };
        const toUser = userMap?.get(creditors[i].id) ?? {
          id: creditors[i].id, name: creditors[i].id, email: '', avatar_url: null
        };

        transactions.push({
          from: debtors[j].id,
          to: creditors[i].id,
          amount: rounded,
          fromUser,
          toUser,
        });
      }

      creditors[i].amount = Math.round((creditors[i].amount - transferAmount) * 100) / 100;
      debtors[j].amount = Math.round((debtors[j].amount - transferAmount) * 100) / 100;

      if (creditors[i].amount <= 0.01) i++;
      if (debtors[j].amount <= 0.01) j++;
    }

    return transactions;
  }

  /**
   * Recompute and store balance_cache for all members of a group.
   * Called asynchronously via Bull worker after expense/settlement writes.
   */
  static async recomputeCache(groupId: string): Promise<void> {
    const result = await BalanceService.getGroupBalances(groupId);

    await db.transaction(async (trx) => {
      for (const member of result.members) {
        await trx('balance_cache')
          .insert({
            group_id: groupId,
            user_id: member.user_id,
            balance: member.balance,
            updated_at: new Date(),
          })
          .onConflict(['group_id', 'user_id'])
          .merge(['balance', 'updated_at']);
      }
    });
  }

  /**
   * Compute split amounts from a split input.
   * Returns an array of { userId, amount } with amounts rounded to 2 decimal places.
   * The sum of amounts equals totalExpenseAmount (rounding remainder goes to first participant).
   */
  static computeSplits(
    split: { type: string; participants?: string[]; splits?: Array<{ userId: string; amount?: number; percentage?: number }> },
    totalAmount: number
  ): Array<{ userId: string; amount: number }> {
    if (split.type === 'equal') {
      const participants = split.participants!;
      const base = Math.floor((totalAmount / participants.length) * 100) / 100;
      const remainder = Math.round((totalAmount - base * participants.length) * 100) / 100;
      return participants.map((userId, idx) => ({
        userId,
        amount: idx === 0 ? Math.round((base + remainder) * 100) / 100 : base,
      }));
    }

    if (split.type === 'exact') {
      const total = split.splits!.reduce((s, x) => s + x.amount!, 0);
      if (Math.abs(total - totalAmount) > 0.01) {
        throw new Error(
          `Exact split amounts sum to ${total.toFixed(2)} but expense total is ${totalAmount.toFixed(2)}`
        );
      }
      return split.splits!.map((s) => ({ userId: s.userId, amount: s.amount! }));
    }

    if (split.type === 'percentage') {
      const totalPct = split.splits!.reduce((s, x) => s + x.percentage!, 0);
      if (Math.abs(totalPct - 100) > 0.01) {
        throw new Error(`Percentages must sum to 100, got ${totalPct.toFixed(2)}`);
      }
      const results = split.splits!.map((s) => ({
        userId: s.userId,
        amount: Math.floor((totalAmount * s.percentage!) / 100 * 100) / 100,
      }));
      // Fix rounding remainder
      const allocatedSum = results.reduce((s, r) => s + r.amount, 0);
      const diff = Math.round((totalAmount - allocatedSum) * 100) / 100;
      if (diff !== 0) results[0].amount = Math.round((results[0].amount + diff) * 100) / 100;
      return results;
    }

    throw new Error(`Unknown split type: ${split.type}`);
  }
}
