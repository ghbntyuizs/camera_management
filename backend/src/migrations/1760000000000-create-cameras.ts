import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateCameras1760000000000 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    // TypeORM synchronize created this same schema in earlier demo versions.
    // Returning normally records the baseline without rewriting existing rows.
    if (await runner.hasTable('cameras')) return;

    await runner.query(`
      CREATE TYPE "cameras_brand_enum" AS ENUM ('tapo', 'hikvision', 'dahua', 'imou', 'other', 'fake')
    `);
    await runner.query(`
      CREATE TABLE "cameras" (
        "id" uuid NOT NULL,
        "name" varchar(120) NOT NULL,
        "location_group" varchar(120),
        "brand" "cameras_brand_enum" NOT NULL DEFAULT 'other',
        "rtsp_main_url" text NOT NULL,
        "rtsp_sub_url" text,
        "username" varchar(255),
        "password_encrypted" text,
        "stream_path" varchar(48) NOT NULL,
        "enabled" boolean NOT NULL DEFAULT true,
        "sort_order" integer NOT NULL DEFAULT 0,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "PK_88b40b9817f9f422121f861e1e8" PRIMARY KEY ("id"),
        CONSTRAINT "UQ_742535db289ee166637d50e9564" UNIQUE ("name"),
        CONSTRAINT "UQ_1e35510d6d2cc64941bdcf0f72e" UNIQUE ("stream_path")
      )
    `);
  }

  async down(): Promise<void> {
    throw new Error('Không thể hoàn tác cấu trúc ban đầu của bảng camera vì bảng này có thể đã chứa dữ liệu từ trước.');
  }
}
