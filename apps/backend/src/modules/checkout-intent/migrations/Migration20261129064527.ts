import { Migration } from "@medusajs/framework/mikro-orm/migrations";

export class Migration20261129064527 extends Migration {

  override async up(): Promise<void> {
    this.addSql(`alter table if exists "checkout_intent" drop constraint if exists "checkout_intent_intent_key_unique";`);
    this.addSql(`create table if not exists "checkout_intent" ("id" text not null, "intent_key" text not null, "cart_id" text not null, "payload_hash" text not null, "order_id" text null, "state" text check ("state" in ('processing', 'committed', 'failed')) not null, "created_at" timestamptz not null default now(), "updated_at" timestamptz not null default now(), "deleted_at" timestamptz null, constraint "checkout_intent_pkey" primary key ("id"));`);
    this.addSql(`CREATE UNIQUE INDEX IF NOT EXISTS "IDX_checkout_intent_intent_key_unique" ON "checkout_intent" ("intent_key") WHERE deleted_at IS NULL;`);
    this.addSql(`CREATE INDEX IF NOT EXISTS "IDX_checkout_intent_deleted_at" ON "checkout_intent" ("deleted_at") WHERE deleted_at IS NULL;`);
  }

  override async down(): Promise<void> {
    this.addSql(`drop table if exists "checkout_intent" cascade;`);
  }

}
