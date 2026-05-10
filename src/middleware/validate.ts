import { Request, Response, NextFunction } from 'express';
import Joi from 'joi';
import { Errors } from './errorHandler';

// Runs a Joi schema against req.body and passes AppError to next() on failure
export function validate(schema: Joi.ObjectSchema) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const { error, value } = schema.validate(req.body, {
      abortEarly: true,
      stripUnknown: true, // prevent mass-assignment
    });
    if (error) {
      const detail = error.details[0];
      const field = detail.path.join('.');
      return next(Errors.badRequest('VALIDATION_ERROR', detail.message, field));
    }
    req.body = value; // use stripped/coerced value
    next();
  };
}

// ─── Validation schemas ────────────────────────────────────────────────────────

export const schemas = {
  // Auth
  register: Joi.object({
    email: Joi.string().email().max(255).required(),
    name: Joi.string().min(2).max(255).required(),
    password: Joi.string().min(8).max(72).required(),
  }),

  login: Joi.object({
    email: Joi.string().email().required(),
    password: Joi.string().required(),
  }),

  // Groups
  createGroup: Joi.object({
    name: Joi.string().min(1).max(60).required(),
    description: Joi.string().max(500).allow('', null).optional(),
    currency: Joi.string().length(3).uppercase().default('KZT'),
  }),

  updateGroup: Joi.object({
    name: Joi.string().min(1).max(60).optional(),
    description: Joi.string().max(500).allow('', null).optional(),
    currency: Joi.string().length(3).uppercase().optional(),
  }).min(1),

  inviteMember: Joi.object({
    email: Joi.string().email().required(),
  }),

  // Expenses
  createExpense: Joi.object({
    title: Joi.string().min(1).max(255).required(),
    amount: Joi.number().positive().max(999_999_999).required(),
    description: Joi.string().max(1000).allow('', null).optional(),
    category: Joi.string()
      .valid('food', 'transport', 'accommodation', 'utilities', 'entertainment', 'other')
      .default('other'),
    expense_date: Joi.date().iso().default(() => new Date()),
    paid_by: Joi.string().uuid().optional(), // defaults to current user
    split: Joi.alternatives().try(
      // Equal split
      Joi.object({
        type: Joi.string().valid('equal').required(),
        participants: Joi.array().items(Joi.string().uuid()).min(1).required(),
      }),
      // Exact amounts
      Joi.object({
        type: Joi.string().valid('exact').required(),
        splits: Joi.array().items(
          Joi.object({ userId: Joi.string().uuid().required(), amount: Joi.number().positive().required() })
        ).min(1).required(),
      }),
      // Percentages (must sum to 100)
      Joi.object({
        type: Joi.string().valid('percentage').required(),
        splits: Joi.array().items(
          Joi.object({ userId: Joi.string().uuid().required(), percentage: Joi.number().positive().max(100).required() })
        ).min(1).required(),
      })
    ).required(),
  }),

  updateExpense: Joi.object({
    title: Joi.string().min(1).max(255).optional(),
    amount: Joi.number().positive().max(999_999_999).optional(),
    description: Joi.string().max(1000).allow('', null).optional(),
    category: Joi.string()
      .valid('food', 'transport', 'accommodation', 'utilities', 'entertainment', 'other')
      .optional(),
    expense_date: Joi.date().iso().optional(),
    split: Joi.object().optional(), // same structure as createExpense.split
  }).min(1),

  // Settlements
  createSettlement: Joi.object({
    to: Joi.string().uuid().required(),
    amount: Joi.number().positive().max(999_999_999).required(),
    note: Joi.string().max(500).allow('', null).optional(),
  }),

  // Query params
  paginationQuery: Joi.object({
    page: Joi.number().integer().min(1).default(1),
    limit: Joi.number().integer().min(1).max(100).default(20),
  }),
};
