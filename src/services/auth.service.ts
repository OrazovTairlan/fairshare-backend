import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'crypto';
import { db } from '../config/db';
import { env } from '../config/env';
import { User, TokenPayload, RefreshToken } from '../types';
import { AppError, Errors } from '../middleware/errorHandler';
import { logger } from '../config/logger';

const BCRYPT_COST = 12;

// ─── Token helpers ─────────────────────────────────────────────────────────────
function signAccess(userId: string): string {
  return jwt.sign({ userId, type: 'access' } as TokenPayload, env.JWT_SECRET, {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

function signRefresh(userId: string): string {
  return jwt.sign({ userId, type: 'refresh' } as TokenPayload, env.JWT_SECRET, {
    expiresIn: env.JWT_REFRESH_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function accessCookieOpts() {
  return {
    httpOnly: true,
    secure: env.isProd(),
    sameSite: 'strict' as const,
    maxAge: 15 * 60 * 1000, // 15 minutes
    path: '/',
  };
}

function refreshCookieOpts() {
  return {
    httpOnly: true,
    secure: env.isProd(),
    sameSite: 'strict' as const,
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
    path: '/api/v1/auth/refresh',
  };
}

// ─── AuthService ───────────────────────────────────────────────────────────────
export class AuthService {
  static async register(email: string, name: string, password: string) {
    const existing = await db<User>('users').where({ email: email.toLowerCase() }).first();
    if (existing) {
      throw Errors.conflict('EMAIL_TAKEN', 'An account with this email already exists');
    }

    const password_hash = await bcrypt.hash(password, BCRYPT_COST);
    const [user] = await db<User>('users')
      .insert({ email: email.toLowerCase(), name, password_hash })
      .returning(['id', 'email', 'name', 'email_verified', 'notifications_enabled', 'created_at']);

    logger.info({ msg: 'User registered', userId: user.id });
    return user;
  }

  static async login(email: string, password: string) {
    const user = await db<User>('users').where({ email: email.toLowerCase() }).first();

    if (!user || !user.password_hash) {
      // Constant-time comparison to prevent timing attacks
      await bcrypt.hash('dummy_password_to_avoid_timing_leak', BCRYPT_COST);
      throw Errors.unauthorized('Invalid email or password');
    }

    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      throw Errors.unauthorized('Invalid email or password');
    }

    return user;
  }

  static async issueTokens(userId: string) {
    const accessToken = signAccess(userId);
    const refreshToken = signRefresh(userId);

    // Store hashed refresh token in DB
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await db<RefreshToken>('refresh_tokens').insert({
      user_id: userId,
      token_hash: hashToken(refreshToken),
      expires_at: expiresAt,
    });

    return { accessToken, refreshToken };
  }

  static async refresh(rawRefreshToken: string) {
    // Verify JWT signature and expiry
    let payload: TokenPayload;
    try {
      payload = jwt.verify(rawRefreshToken, env.JWT_SECRET) as TokenPayload;
    } catch {
      throw Errors.unauthorized('Invalid or expired refresh token');
    }

    if (payload.type !== 'refresh') {
      throw Errors.unauthorized('Invalid token type');
    }

    // Check token exists in DB and hasn't been revoked
    const stored = await db<RefreshToken>('refresh_tokens')
      .where({ user_id: payload.userId, token_hash: hashToken(rawRefreshToken) })
      .whereNull('revoked_at')
      .where('expires_at', '>', new Date())
      .first();

    if (!stored) {
      throw Errors.unauthorized('Refresh token has been revoked or expired');
    }

    // Revoke old token (rotation)
    await db<RefreshToken>('refresh_tokens')
      .where({ id: stored.id })
      .update({ revoked_at: new Date() });

    // Issue new token pair
    const user = await db<User>('users').where({ id: payload.userId }).first();
    if (!user) throw Errors.unauthorized('User not found');

    return { user, tokens: await AuthService.issueTokens(payload.userId) };
  }

  static async logout(rawRefreshToken: string | undefined) {
    if (!rawRefreshToken) return;
    await db<RefreshToken>('refresh_tokens')
      .where({ token_hash: hashToken(rawRefreshToken) })
      .whereNull('revoked_at')
      .update({ revoked_at: new Date() });
  }

  // Return access/refresh cookie options (needed by controller to set cookies)
  static cookieOptions() {
    return { access: accessCookieOpts(), refresh: refreshCookieOpts() };
  }

  static clearCookieOptions() {
    return {
      access: { ...accessCookieOpts(), maxAge: 0 },
      refresh: { ...refreshCookieOpts(), maxAge: 0 },
    };
  }

    static async updateMe(
        userId: string,
        data: { name?: string; notifications_enabled?: boolean }
    ) {
        const updates: Record<string, unknown> = { updated_at: new Date() };
        if (data.name !== undefined) updates.name = data.name;
        if (data.notifications_enabled !== undefined)
            updates.notifications_enabled = data.notifications_enabled;

        const [user] = await db<User>('users')
            .where({ id: userId })
            .update(updates)
            .returning([
                'id', 'email', 'name', 'avatar_url',
                'email_verified', 'notifications_enabled', 'created_at',
            ]);
        return user;
    }

    static async deleteAccount(userId: string): Promise<void> {
        await db.transaction(async (trx) => {
            // 1. Soft-delete all expenses where user was payer
            await trx('expenses')
                .where({ paid_by: userId })
                .whereNull('deleted_at')
                .update({ deleted_at: new Date() });

            // 2. Remove their expense splits (anonymize: other members' balances
            //    will be recomputed; slight balance drift is acceptable for MVP)
            await trx('expense_splits').where({ user_id: userId }).delete();

            // 3. Soft-delete settlements involving this user
            await trx('settlements')
                .where(function () {
                    this.where('from_user', userId).orWhere('to_user', userId);
                })
                .whereNull('deleted_at')
                .update({ deleted_at: new Date() });

            // 4. Remove from all groups
            await trx('group_members').where({ user_id: userId }).delete();

            // 5. Revoke refresh tokens
            await trx('refresh_tokens')
                .where({ user_id: userId })
                .update({ revoked_at: new Date() });

            // 6. Remove balance cache entries
            await trx('balance_cache').where({ user_id: userId }).delete();

            // 7. Remove audit log entries
            await trx('audit_log').where({ user_id: userId }).delete();

            // 8. Remove login attempts
            await trx('login_attempts')
                .where('identifier', 'like', `%${userId}%`)
                .delete();

            // 9. Finally delete the user record
            await trx('users').where({ id: userId }).delete();
        });
    }
}
