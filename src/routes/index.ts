import { Router } from 'express';
import {
    authController,
    groupController,
    expenseController,
    settlementController,
} from '../controllers/index';
import { authenticate, requireGroupMember, requireGroupAdmin } from '../middleware/auth';
import { validate, schemas } from '../middleware/validate';
import { authLimiter } from '../middleware/rateLimit';
import { asyncHandler } from '../middleware/errorHandler';
import Joi from 'joi';

// ─── Auth ─────────────────────────────────────────────────────────────────────
export const authRouter = Router();

authRouter.post('/register', authLimiter, validate(schemas.register), asyncHandler(authController.register));
authRouter.post('/login',    authLimiter, validate(schemas.login),    asyncHandler(authController.login));
authRouter.post('/refresh',  asyncHandler(authController.refresh));
authRouter.post('/logout',   asyncHandler(authController.logout));
authRouter.get('/me',        authenticate, asyncHandler(authController.me));
authRouter.patch(
    '/me',
    authenticate,
    validate(
        Joi.object({
            name: Joi.string().min(2).max(255).optional(),
            notifications_enabled: Joi.boolean().optional(),
        }).min(1)
    ),
    asyncHandler(authController.updateMe)
);
authRouter.delete('/me', authenticate, asyncHandler(authController.deleteMe));

// ─── Groups ───────────────────────────────────────────────────────────────────
export const groupRouter = Router();

groupRouter.get('/',  authenticate, asyncHandler(groupController.list));
groupRouter.post('/', authenticate, validate(schemas.createGroup), asyncHandler(groupController.create));

// Cross-group balance total (US-04)
groupRouter.get('/me/total-balance', authenticate, asyncHandler(groupController.totalBalance));

groupRouter.get('/:id',    authenticate, requireGroupMember, asyncHandler(groupController.get));
groupRouter.patch('/:id',  authenticate, requireGroupAdmin,  validate(schemas.updateGroup), asyncHandler(groupController.update));
groupRouter.delete('/:id', authenticate, requireGroupAdmin,  asyncHandler(groupController.archive));

groupRouter.post('/:id/invite',           authenticate, requireGroupAdmin, validate(schemas.inviteMember), asyncHandler(groupController.invite));
groupRouter.post('/invite/:token/accept', authenticate, asyncHandler(groupController.acceptInvite));
groupRouter.delete('/:id/members/:uid',   authenticate, requireGroupAdmin, asyncHandler(groupController.removeMember));

groupRouter.get('/:id/balances', authenticate, requireGroupMember, asyncHandler(groupController.balances));
groupRouter.get('/:id/activity', authenticate, requireGroupMember, asyncHandler(groupController.activityFeed));

// ─── Expenses ─────────────────────────────────────────────────────────────────
export const expenseRouter = Router({ mergeParams: true });

expenseRouter.get('/',        authenticate, requireGroupMember, asyncHandler(expenseController.list));
expenseRouter.post('/',       authenticate, requireGroupMember, validate(schemas.createExpense), asyncHandler(expenseController.create));
expenseRouter.get('/:eid',    authenticate, requireGroupMember, asyncHandler(expenseController.get));
expenseRouter.patch('/:eid',  authenticate, requireGroupMember, validate(schemas.updateExpense), asyncHandler(expenseController.update));
expenseRouter.delete('/:eid', authenticate, requireGroupMember, asyncHandler(expenseController.delete));

// ─── Settlements ──────────────────────────────────────────────────────────────
export const settlementRouter = Router({ mergeParams: true });

settlementRouter.get('/',        authenticate, requireGroupMember, asyncHandler(settlementController.list));
settlementRouter.post('/',       authenticate, requireGroupMember, validate(schemas.createSettlement), asyncHandler(settlementController.create));
settlementRouter.delete('/:sid', authenticate, requireGroupMember, asyncHandler(settlementController.delete));