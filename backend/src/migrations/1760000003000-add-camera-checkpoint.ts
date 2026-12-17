import type { MigrationInterface, QueryRunner } from 'typeorm';

export class AddCameraCheckpoint1760000003000 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE cameras ADD COLUMN checkpoint varchar(120)');
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('ALTER TABLE cameras DROP COLUMN checkpoint');
  }
}
