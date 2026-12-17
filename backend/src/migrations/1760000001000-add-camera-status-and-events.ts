import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCameraStatusAndEvents1760000001000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TYPE "cameras_status_enum" AS ENUM ('unknown', 'connecting', 'online', 'offline')
    `);
    await runner.query(`
      ALTER TABLE "cameras"
        ADD COLUMN "status" "cameras_status_enum" NOT NULL DEFAULT 'unknown',
        ADD COLUMN "last_seen_at" timestamptz,
        ADD COLUMN "last_status_change_at" timestamptz
    `);
    await runner.query(`
      CREATE TABLE "camera_events" (
        "id" uuid PRIMARY KEY,
        "camera_id" uuid NOT NULL REFERENCES "cameras" ("id") ON DELETE CASCADE,
        "type" text NOT NULL,
        "message" text NOT NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      )
    `);
    await runner.query('CREATE INDEX "IDX_camera_events_camera_created_at" ON "camera_events" ("camera_id", "created_at" DESC)');
    await runner.query('CREATE INDEX "IDX_camera_events_created_at" ON "camera_events" ("created_at")');
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DROP TABLE "camera_events"');
    await runner.query(`
      ALTER TABLE "cameras"
        DROP COLUMN "last_status_change_at",
        DROP COLUMN "last_seen_at",
        DROP COLUMN "status"
    `);
    await runner.query('DROP TYPE "cameras_status_enum"');
  }
}
