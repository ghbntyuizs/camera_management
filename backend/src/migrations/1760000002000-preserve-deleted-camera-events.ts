import type { MigrationInterface, QueryRunner } from 'typeorm';

export class PreserveDeletedCameraEvents1760000002000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE camera_events
        ALTER COLUMN camera_id DROP NOT NULL,
        ADD COLUMN deleted_camera_id uuid,
        ADD CONSTRAINT "CHK_camera_events_camera_reference"
          CHECK ((camera_id IS NOT NULL AND deleted_camera_id IS NULL AND type <> 'deleted')
            OR (camera_id IS NULL AND deleted_camera_id IS NOT NULL AND type = 'deleted'))
    `);
    await runner.query('CREATE INDEX "IDX_camera_events_deleted_camera" ON camera_events (deleted_camera_id, created_at DESC) WHERE deleted_camera_id IS NOT NULL');
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query('DELETE FROM camera_events WHERE deleted_camera_id IS NOT NULL');
    await runner.query('DROP INDEX "IDX_camera_events_deleted_camera"');
    await runner.query(`
      ALTER TABLE camera_events DROP CONSTRAINT "CHK_camera_events_camera_reference",
        DROP COLUMN deleted_camera_id, ALTER COLUMN camera_id SET NOT NULL
    `);
  }
}
