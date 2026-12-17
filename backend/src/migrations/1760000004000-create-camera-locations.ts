import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCameraLocations1760000004000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      CREATE TABLE camera_targets (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        name varchar(120) NOT NULL UNIQUE
      );
      CREATE TABLE camera_checkpoints (
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
        target_name varchar(120) NOT NULL REFERENCES camera_targets(name) ON UPDATE CASCADE ON DELETE RESTRICT,
        name varchar(120) NOT NULL,
        UNIQUE (target_name, name)
      );
      INSERT INTO camera_targets(name)
      SELECT DISTINCT location_group FROM cameras WHERE location_group IS NOT NULL;
      INSERT INTO camera_checkpoints(target_name, name)
      SELECT DISTINCT location_group, checkpoint FROM cameras WHERE location_group IS NOT NULL AND checkpoint IS NOT NULL;
      CREATE INDEX cameras_location_idx ON cameras(location_group, checkpoint);
      ALTER TABLE cameras
        ADD CONSTRAINT cameras_target_fk FOREIGN KEY (location_group) REFERENCES camera_targets(name) DEFERRABLE INITIALLY DEFERRED,
        ADD CONSTRAINT cameras_checkpoint_fk FOREIGN KEY (location_group, checkpoint)
          REFERENCES camera_checkpoints(target_name, name) DEFERRABLE INITIALLY DEFERRED;
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      ALTER TABLE cameras DROP CONSTRAINT cameras_checkpoint_fk, DROP CONSTRAINT cameras_target_fk;
      DROP INDEX cameras_location_idx;
      DROP TABLE camera_checkpoints;
      DROP TABLE camera_targets;
    `);
  }
}
