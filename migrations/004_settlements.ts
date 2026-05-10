import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // ─── Settlements ─────────────────────────────────────────────────────────────
  await knex.schema.createTable('settlements', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('group_id').notNullable().references('id').inTable('groups').onDelete('CASCADE');
    t.uuid('from_user').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.uuid('to_user').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.decimal('amount', 15, 2).notNullable();
    t.text('note').nullable();
    t.timestamps(true, true);
    t.timestamp('deleted_at', { useTz: true }).nullable(); // allow edit/delete within 7 days
  });
  await knex.schema.raw('CREATE INDEX idx_settlements_group_id ON settlements(group_id) WHERE deleted_at IS NULL');

  // ─── Audit log (immutable activity feed) ─────────────────────────────────────
  await knex.schema.createTable('audit_log', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('group_id').nullable().references('id').inTable('groups').onDelete('SET NULL');
    t.uuid('user_id').nullable().references('id').inTable('users').onDelete('SET NULL');
    t.string('action', 100).notNullable(); // e.g. 'expense.created', 'settlement.created', 'member.joined'
    t.string('entity_type', 50).nullable(); // 'expense', 'settlement', 'group', 'member'
    t.uuid('entity_id').nullable();
    t.jsonb('metadata').nullable(); // arbitrary extra data
    t.timestamp('created_at', { useTz: true }).defaultTo(knex.fn.now());
  });
  await knex.schema.raw('CREATE INDEX idx_audit_group_id ON audit_log(group_id, created_at DESC)');
  await knex.schema.raw('CREATE INDEX idx_audit_user_id ON audit_log(user_id)');
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('audit_log');
  await knex.schema.dropTableIfExists('settlements');
}
