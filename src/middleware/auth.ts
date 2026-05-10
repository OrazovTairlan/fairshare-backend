import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { env } from '../config/env';
import { db } from '../config/db';
import { TokenPayload, AuthenticatedRequest, User } from '../types';
import { Errors } from './errorHandler';

// Verify access token and attach user to request
export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const token: string | undefined = req.cookies?.access_token;

    if (!token) {
      return next(Errors.unauthorized('No access token provided'));
    }

    let payload: TokenPayload;
    try {
      payload = jwt.verify(token, env.JWT_SECRET) as TokenPayload;
    } catch {
      return next(Errors.unauthorized('Invalid or expired access token'));
    }

    if (payload.type !== 'access') {
      return next(Errors.unauthorized('Invalid token type'));
    }

    const user = await db<User>('users').where({ id: payload.userId }).first();
    if (!user) {
      return next(Errors.unauthorized('User not found'));
    }

    (req as AuthenticatedRequest).user = user;
    next();
  } catch (err) {
    next(err);
  }
}

// Verify that the authenticated user is a member of the target group
export async function requireGroupMember(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = (req as AuthenticatedRequest).user;
    const groupId = req.params.id;

    const membership = await db('group_members')
      .where({ group_id: groupId, user_id: user.id })
      .first();

    if (!membership) {
      return next(Errors.forbidden('You are not a member of this group'));
    }

    // Attach role to request for downstream checks
    (req as AuthenticatedRequest & { memberRole: string }).memberRole = membership.role;
    next();
  } catch (err) {
    next(err);
  }
}

// Verify that the authenticated user is an admin of the target group
export async function requireGroupAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const user = (req as AuthenticatedRequest).user;
    const groupId = req.params.id;

    const membership = await db('group_members')
      .where({ group_id: groupId, user_id: user.id, role: 'admin' })
      .first();

    if (!membership) {
      return next(Errors.forbidden('Group admin role required'));
    }

    next();
  } catch (err) {
    next(err);
  }
}
