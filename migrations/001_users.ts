import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  // ─── Users ──────────────────────────────────────────────────────────────────
  await knex.schema.createTable('users', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.string('email', 255).notNullable().unique();
    t.string('name', 255).notNullable();
    t.string('password_hash', 255).nullable(); // null for OAuth-only users
    t.text('avatar_url').nullable();
    t.string('google_id', 255).nullable().unique();
    t.boolean('email_verified').notNullable().defaultTo(false);
    t.boolean('notifications_enabled').notNullable().defaultTo(true);
    t.timestamps(true, true); // created_at, updated_at
  });

  // ─── Refresh tokens ─────────────────────────────────────────────────────────
  await knex.schema.createTable('refresh_tokens', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.uuid('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('token_hash', 255).notNullable();
    t.timestamp('expires_at', { useTz: true }).notNullable();
    t.timestamp('revoked_at', { useTz: true }).nullable();
    t.timestamp('created_at', { useTz: true }).defaultTo(knex.fn.now());
  });

  // ─── Login attempts (for rate limiting persistence) ──────────────────────────
  await knex.schema.createTable('login_attempts', (t) => {
    t.uuid('id').primary().defaultTo(knex.raw('gen_random_uuid()'));
    t.string('identifier', 500).notNullable(); // ip:email
    t.integer('attempts').notNullable().defaultTo(0);
    t.timestamp('locked_until', { useTz: true }).nullable();
    t.timestamp('last_attempt_at', { useTz: true }).defaultTo(knex.fn.now());
  });
  await knex.schema.raw('CREATE INDEX idx_login_attempts_identifier ON login_attempts(identifier)');
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('login_attempts');
  await knex.schema.dropTableIfExists('refresh_tokens');
  await knex.schema.dropTableIfExists('users');
}
