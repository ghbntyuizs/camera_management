import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { eventMessages, type CameraEventType } from './camera-events';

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
