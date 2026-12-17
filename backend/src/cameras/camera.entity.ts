import { Column, CreateDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { CameraStatus } from '../health/camera-health-state';

export enum Brand {
  Tapo = 'tapo',
  Hikvision = 'hikvision',
  Dahua = 'dahua',
  Imou = 'imou',
  Other = 'other',
  Fake = 'fake',
}

@Entity('cameras')
export class Camera {
  @PrimaryColumn('uuid') id!: string;
  @Column('varchar', { length: 120, unique: true }) name!: string;
  @Column('varchar', { length: 120, nullable: true }) location_group!: string | null;
  @Column('varchar', { length: 120, nullable: true }) checkpoint!: string | null;
  @Column({ type: 'enum', enum: Brand, default: Brand.Other }) brand!: Brand;
  @Column('text') rtsp_main_url!: string;
  @Column('text', { nullable: true }) rtsp_sub_url!: string | null;
  @Column('varchar', { length: 255, nullable: true }) username!: string | null;
  @Column('text', { nullable: true }) password_encrypted!: string | null;
  @Column('varchar', { length: 48, unique: true }) stream_path!: string;
  @Column('boolean', { default: true }) enabled!: boolean;
  @Column('integer', { default: 0 }) sort_order!: number;
  @CreateDateColumn({ type: 'timestamptz' }) created_at!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updated_at!: Date;
  @Column({ type: 'enum', enum: CameraStatus, default: CameraStatus.Unknown }) status!: CameraStatus;
  @Column('timestamptz', { nullable: true }) last_seen_at!: Date | null;
  @Column('timestamptz', { nullable: true }) last_status_change_at!: Date | null;
}
