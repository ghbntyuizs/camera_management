import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf } from 'class-validator';
import { Brand } from './camera.entity';
import { eventMessages, type CameraEventType } from '../events/camera-events';

export class ConnectionInput {
  @ApiProperty({ example: 'rtsp://mediamtx:8554/cam1_main', description: 'URL RTSP của luồng nét' })
  @IsString({ message: 'Giá trị phải là chuỗi ký tự.' })
  @Length(1, 2048, { message: 'Giá trị phải có từ 1 đến 2048 ký tự.' })
  rtsp_main_url!: string;

  @ApiPropertyOptional({ example: 'rtsp://mediamtx:8554/cam1_sub', nullable: true, description: 'URL RTSP của luồng nhẹ' })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString({ message: 'Giá trị phải là chuỗi ký tự.' })
  @Length(0, 2048, { message: 'Giá trị phải có từ 0 đến 2048 ký tự.' })
  rtsp_sub_url?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'Tên đăng nhập RTSP' })
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString({ message: 'Giá trị phải là chuỗi ký tự.' })
  @Length(0, 255, { message: 'Giá trị phải có từ 0 đến 255 ký tự.' })
  username?: string | null;

  @ApiPropertyOptional({ format: 'password', writeOnly: true, description: 'Để trống khi sửa để giữ mật khẩu đã lưu' })
  @ValidateIf((_, value) => value !== undefined)
  @IsString({ message: 'Giá trị phải là chuỗi ký tự.' })
  @Length(0, 1024, { message: 'Giá trị phải có từ 0 đến 1024 ký tự.' })
  password?: string;
}

export class CreateCameraInput extends ConnectionInput {
  @ApiProperty({ example: 'Camera sảnh', description: 'Tên camera' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString({ message: 'Giá trị phải là chuỗi ký tự.' })
  @Length(1, 120, { message: 'Giá trị phải có từ 1 đến 120 ký tự.' })
  name!: string;

  @ApiPropertyOptional({ example: 'Công ty Dược', nullable: true, description: 'Mục tiêu của camera' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString({ message: 'Giá trị phải là chuỗi ký tự.' })
  @Length(0, 120, { message: 'Giá trị phải có từ 0 đến 120 ký tự.' })
  location_group?: string | null;

  @ApiPropertyOptional({ example: 'Cổng chính', nullable: true, description: 'Checkpoint của camera' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @ValidateIf((_, value) => value !== undefined && value !== null)
  @IsString({ message: 'Giá trị phải là chuỗi ký tự.' })
  @Length(0, 120, { message: 'Giá trị phải có từ 0 đến 120 ký tự.' })
  checkpoint?: string | null;

  @ApiPropertyOptional({ enum: Brand, default: Brand.Other, description: 'Hãng camera' })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(Brand, { message: 'Hãng camera không hợp lệ.' })
  brand?: Brand;

  @ApiPropertyOptional({ default: true, description: 'Trạng thái bật hoặc tắt' })
  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean({ message: 'Giá trị phải là đúng hoặc sai.' })
  enabled?: boolean;

  @ApiPropertyOptional({ default: 0, description: 'Thứ tự hiển thị' })
  @ValidateIf((_, value) => value !== undefined)
  @IsInt({ message: 'Giá trị phải là số nguyên.' })
  @Min(0, { message: 'Giá trị phải từ 0 trở lên.' })
  @Max(2147483647, { message: 'Giá trị không được vượt quá 2147483647.' })
  sort_order?: number;
}

export class UpdateCameraInput extends PartialType(CreateCameraInput, { skipNullProperties: false }) {}

export class EnabledInput {
  @ApiProperty({ description: 'Trạng thái bật hoặc tắt' })
  @IsBoolean({ message: 'Giá trị phải là đúng hoặc sai.' })
  enabled!: boolean;
}

export class TestConnectionInput extends PartialType(ConnectionInput, { skipNullProperties: false }) {
  @ApiPropertyOptional({ enum: Brand, description: 'Hãng camera' })
  @ValidateIf((_, value) => value !== undefined)
  @IsEnum(Brand, { message: 'Hãng camera không hợp lệ.' })
  brand?: Brand;

  @ApiPropertyOptional({ enum: ['main', 'sub'], description: 'Bỏ qua trường này để kiểm tra mọi luồng đã cấu hình' })
  @ValidateIf((_, value) => value !== undefined)
  @IsIn(['main', 'sub'], { message: 'Hãy chọn luồng nét hoặc luồng nhẹ.' })
  stream?: 'main' | 'sub';

  @ApiPropertyOptional({ format: 'uuid', description: 'Dùng thông tin đăng nhập đã lưu khi kiểm tra camera đang sửa' })
  @ValidateIf((_, value) => value !== undefined)
  @IsUUID(undefined, { message: 'Mã định danh không hợp lệ.' })
  camera_id?: string;
}

export class EventsQuery {
  @ApiPropertyOptional({ format: 'uuid', description: 'Mã camera dùng để lọc sự kiện' })
  @IsOptional()
  @IsUUID(undefined, { message: 'Mã định danh không hợp lệ.' })
  cameraId?: string;

  @ApiPropertyOptional({ enum: Object.keys(eventMessages), description: 'Loại sự kiện' })
  @IsOptional()
  @IsIn(Object.keys(eventMessages), { message: 'Loại sự kiện không hợp lệ.' })
  type?: CameraEventType;

  @ApiPropertyOptional({ default: 1, minimum: 1, description: 'Số trang' })
  @Type(() => Number)
  @IsInt({ message: 'Giá trị phải là số nguyên.' })
  @Min(1, { message: 'Giá trị phải từ 1 trở lên.' })
  @Max(1000000, { message: 'Giá trị không được vượt quá 1000000.' })
  page = 1;

  @ApiPropertyOptional({ default: 50, minimum: 1, maximum: 200, description: 'Số sự kiện mỗi trang' })
  @Type(() => Number)
  @IsInt({ message: 'Giá trị phải là số nguyên.' })
  @Min(1, { message: 'Giá trị phải từ 1 trở lên.' })
  @Max(200, { message: 'Giá trị không được vượt quá 200.' })
  pageSize = 50;
}
