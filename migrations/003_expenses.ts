import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // ─── Expenses ────────────────────────────────────────────────────────────────
  await knex.schema.createTable('expenses', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('group_id').notNullable().references('id').inTable('groups').onDelete('CASCADE');
    t.uuid('paid_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.string('title', 255).notNullable();
    t.decimal('amount', 15, 2).notNullable();
    t.string('currency', 3).notNullable().defaultTo('KZT');
    t.enu('category', ['food', 'transport', 'accommodation', 'utilities', 'entertainment', 'other'])
      .notNullable().defaultTo('other');
    t.text('description').nullable();
    t.date('expense_date').notNullable().defaultTo(knex.fn.now());
    // Idempotency key to prevent duplicates on retry
    t.string('idempotency_key', 255).nullable().unique();
    t.timestamps(true, true);
    t.timestamp('deleted_at', { useTz: true }).nullable(); // soft delete
  });
  await knex.schema.raw('CREATE INDEX idx_expenses_group_id ON expenses(group_id) WHERE deleted_at IS NULL');
  await knex.schema.raw('CREATE INDEX idx_expenses_paid_by ON expenses(paid_by)');

  // ─── Expense splits ───────────────────────────────────────────────────────────
  await knex.schema.createTable('expense_splits', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('expense_id').notNullable().references('id').inTable('expenses').onDelete('CASCADE');
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.decimal('amount', 15, 2).notNullable();
    t.timestamp('created_at', { useTz: true }).defaultTo(knex.fn.now());
  });
  await knex.schema.raw('CREATE INDEX idx_splits_expense_id ON expense_splits(expense_id)');
  await knex.schema.raw('CREATE INDEX idx_splits_user_id ON expense_splits(user_id)');

  // ─── Balance cache (denormalized, recomputed after expense writes) ────────────
  await knex.schema.createTable('balance_cache', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('group_id').notNullable().references('id').inTable('groups').onDelete('CASCADE');
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.decimal('balance', 15, 2).notNullable().defaultTo(0);
    t.timestamp('updated_at', { useTz: true }).defaultTo(knex.fn.now());
    t.unique(['group_id', 'user_id']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('balance_cache');
  await knex.schema.dropTableIfExists('expense_splits');
  await knex.schema.dropTableIfExists('expenses');
}
