import { Request, Response } from 'express';
import { AuthService } from '../services/auth.service';
import { GroupService } from '../services/group.service';
import { BalanceService } from '../services/balance.service';
import { ExpenseService } from '../services/expense.service';
import { SettlementService, ActivityFeedService } from '../services/settlement.service';
import { AuthenticatedRequest } from '../types';

// ─── Auth ─────────────────────────────────────────────────────────────────────
export const authController = {
    async register(req: Request, res: Response) {
        const { email, name, password } = req.body;
        const user = await AuthService.register(email, name, password);
        const { accessToken, refreshToken } = await AuthService.issueTokens(user.id);
        const opts = AuthService.cookieOptions();
        res
            .cookie('access_token', accessToken, opts.access)
            .cookie('refresh_token', refreshToken, opts.refresh)
            .status(201)
            .json({ user: { id: user.id, email: user.email, name: user.name } });
    },

    async login(req: Request, res: Response) {
        const { email, password } = req.body;
        const user = await AuthService.login(email, password);
        const { accessToken, refreshToken } = await AuthService.issueTokens(user.id);
        const opts = AuthService.cookieOptions();
        res
            .cookie('access_token', accessToken, opts.access)
            .cookie('refresh_token', refreshToken, opts.refresh)
            .status(200)
            .json({ user: { id: user.id, email: user.email, name: user.name } });
    },

    async refresh(req: Request, res: Response) {
        const rawRefresh = req.cookies?.refresh_token;
        if (!rawRefresh) {
            return res
                .status(401)
                .json({ error: { code: 'NO_REFRESH_TOKEN', message: 'Refresh token missing' } });
        }
        const { user, tokens } = await AuthService.refresh(rawRefresh);
        const opts = AuthService.cookieOptions();
        res
            .cookie('access_token', tokens.accessToken, opts.access)
            .cookie('refresh_token', tokens.refreshToken, opts.refresh)
            .status(200)
            .json({ user: { id: user.id, email: user.email, name: user.name } });
    },

    async logout(req: Request, res: Response) {
        const rawRefresh = req.cookies?.refresh_token;
        await AuthService.logout(rawRefresh);
        const opts = AuthService.clearCookieOptions();
        res
            .cookie('access_token', '', opts.access)
            .cookie('refresh_token', '', opts.refresh)
            .status(200)
            .json({});
    },

    async me(req: Request, res: Response) {
        const user = (req as AuthenticatedRequest).user;
        res.json({
            id: user.id,
            email: user.email,
            name: user.name,
            avatar_url: user.avatar_url,
            notifications_enabled: user.notifications_enabled,
        });
    },

    async updateMe(req: Request, res: Response) {
        const user = (req as AuthenticatedRequest).user;
        const updated = await AuthService.updateMe(user.id, req.body);
        res.json({
            id: updated.id,
            email: updated.email,
            name: updated.name,
            avatar_url: updated.avatar_url,
            notifications_enabled: updated.notifications_enabled,
        });
    },

    async deleteMe(req: Request, res: Response) {
        const user = (req as AuthenticatedRequest).user;
        await AuthService.deleteAccount(user.id);
        const opts = AuthService.clearCookieOptions();
        res
            .cookie('access_token', '', opts.access)
            .cookie('refresh_token', '', opts.refresh)
            .status(200)
            .json({ message: 'Account deleted' });
    },
};

// ─── Groups ───────────────────────────────────────────────────────────────────
export const groupController = {
    async list(req: Request, res: Response) {
        const userId = (req as AuthenticatedRequest).user.id;
        const groups = await GroupService.getUserGroups(userId);
        res.json(groups);
    },

    async totalBalance(req: Request, res: Response) {
        const userId = (req as AuthenticatedRequest).user.id;
        const total = await GroupService.getUserTotalBalance(userId);
        res.json({ total });
    },

    async create(req: Request, res: Response) {
        const userId = (req as AuthenticatedRequest).user.id;
        const group = await GroupService.createGroup(userId, req.body);
        res.status(201).json(group);
    },

    async get(req: Request, res: Response) {
        const userId = (req as AuthenticatedRequest).user.id;
        const group = await GroupService.getGroup(req.params.id, userId);
        res.json(group);
    },

    async update(req: Request, res: Response) {
        const group = await GroupService.updateGroup(req.params.id, req.body);
        res.json(group);
    },

    async archive(req: Request, res: Response) {
        await GroupService.archiveGroup(req.params.id);
        res.status(200).json({});
    },

    async invite(req: Request, res: Response) {
        const userId = (req as AuthenticatedRequest).user.id;
        const result = await GroupService.inviteMember(req.params.id, userId, req.body.email);
        res.status(201).json(result);
    },

    async acceptInvite(req: Request, res: Response) {
        const userId = (req as AuthenticatedRequest).user.id;
        await GroupService.acceptInvitation(req.params.token, userId);
        res.status(200).json({ message: 'Invitation accepted' });
    },

    async removeMember(req: Request, res: Response) {
        await GroupService.removeMember(req.params.id, req.params.uid);
        res.status(200).json({});
    },

    async balances(req: Request, res: Response) {
        const result = await BalanceService.getGroupBalances(req.params.id);
        res.json(result);
    },

    async activityFeed(req: Request, res: Response) {
        const { page, limit, from, to } = req.query as Record<string, string>;
        const result = await ActivityFeedService.getFeed(req.params.id, {
            page: page ? parseInt(page) : 1,
            limit: limit ? parseInt(limit) : 20,
            from,
            to,
        });
        res.json(result);
    },
};

// ─── Expenses ─────────────────────────────────────────────────────────────────
export const expenseController = {
    async list(req: Request, res: Response) {
        const { page, limit, from, to } = req.query as Record<string, string>;
        const result = await ExpenseService.getExpenses(req.params.id, {
            page: page ? parseInt(page) : 1,
            limit: limit ? parseInt(limit) : 20,
            from,
            to,
        });
        res.json(result);
    },

    async create(req: Request, res: Response) {
        const userId = (req as AuthenticatedRequest).user.id;
        const idempotencyKey = req.headers['idempotency-key'] as string | undefined;
        const expense = await ExpenseService.createExpense(
            req.params.id,
            userId,
            req.body,
            idempotencyKey
        );
        res.status(201).json(expense);
    },

    async get(req: Request, res: Response) {
        const expense = await ExpenseService.getExpenseById(req.params.eid, req.params.id);
        res.json(expense);
    },

    async update(req: Request, res: Response) {
        const userId = (req as AuthenticatedRequest).user.id;
        const expense = await ExpenseService.updateExpense(
            req.params.eid,
            req.params.id,
            userId,
            req.body
        );
        res.json(expense);
    },

    async delete(req: Request, res: Response) {
        const userId = (req as AuthenticatedRequest).user.id;
        await ExpenseService.deleteExpense(req.params.eid, req.params.id, userId);
        res.status(200).json({});
    },
};

// ─── Settlements ──────────────────────────────────────────────────────────────
export const settlementController = {
    async list(req: Request, res: Response) {
        const { page, limit } = req.query as Record<string, string>;
        const result = await SettlementService.getSettlements(req.params.id, {
            page: page ? parseInt(page) : 1,
            limit: limit ? parseInt(limit) : 20,
        });
        res.json(result);
    },

    async create(req: Request, res: Response) {
        const userId = (req as AuthenticatedRequest).user.id;
        const { to, amount, note } = req.body;
        const settlement = await SettlementService.createSettlement(
            req.params.id,
            userId,
            to,
            amount,
            note
        );
        res.status(201).json(settlement);
    },

    async delete(req: Request, res: Response) {
        const userId = (req as AuthenticatedRequest).user.id;
        await SettlementService.deleteSettlement(req.params.sid, req.params.id, userId);
        res.status(200).json({});
    },
};