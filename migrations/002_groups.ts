import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // ─── Groups ─────────────────────────────────────────────────────────────────
  await knex.schema.createTable('groups', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.string('name', 60).notNullable();
    t.text('description').nullable();
    t.string('currency', 3).notNullable().defaultTo('KZT');
    t.uuid('created_by').notNullable().references('id').inTable('users').onDelete('RESTRICT');
    t.boolean('is_archived').notNullable().defaultTo(false);
    t.timestamps(true, true);
  });

  // ─── Group members ───────────────────────────────────────────────────────────
  await knex.schema.createTable('group_members', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('group_id').notNullable().references('id').inTable('groups').onDelete('CASCADE');
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.enu('role', ['admin', 'member']).notNullable().defaultTo('member');
    t.timestamp('joined_at', { useTz: true }).defaultTo(knex.fn.now());
    t.unique(['group_id', 'user_id']);
  });
  await knex.schema.raw('CREATE INDEX idx_group_members_user_id ON group_members(user_id)');
  await knex.schema.raw('CREATE INDEX idx_group_members_group_id ON group_members(group_id)');

  // ─── Invitations ─────────────────────────────────────────────────────────────
  await knex.schema.createTable('invitations', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('group_id').notNullable().references('id').inTable('groups').onDelete('CASCADE');
    t.uuid('invited_by').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('email', 255).notNullable();
    t.string('token', 255).notNullable().unique();
    t.enu('status', ['pending', 'accepted', 'declined', 'expired']).notNullable().defaultTo('pending');
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.timestamp('created_at', { useTz: true }).defaultTo(knex.fn.now());
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('invitations');
  await knex.schema.dropTableIfExists('group_members');
  await knex.schema.dropTableIfExists('groups');
}
