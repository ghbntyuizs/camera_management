import {
  Body, ConflictException, Controller, Delete, Get, HttpCode, Injectable, NotFoundException,
  Param, ParseUUIDPipe, Patch, Post, UseGuards,
} from '@nestjs/common';
import { ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsString, Length } from 'class-validator';
import { QueryFailedError, type EntityManager } from 'typeorm';
import { database } from '../database';
import { DemoAccessGuard } from '../common/demo-access.guard';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export async function ensureCameraLocation(manager: EntityManager, target: string | null, checkpoint: string | null) {
  if (!target) return;
  await manager.query('INSERT INTO camera_targets(name) VALUES ($1) ON CONFLICT (name) DO NOTHING', [target]);
  if (checkpoint) {
    await manager.query(`
      INSERT INTO camera_checkpoints(target_name, name) VALUES ($1, $2) ON CONFLICT (target_name, name) DO NOTHING
    `, [target, checkpoint]);
  }
}

class LocationName {
  @ApiProperty({ maxLength: 120, description: 'Tên mục tiêu hoặc checkpoint' })
  @Transform(({ value }) => typeof value === 'string' ? value.trim() : value)
  @IsString({ message: 'Tên phải là chuỗi ký tự.', context: { label: 'tên mục tiêu hoặc checkpoint' } })
  @Length(1, 120, { message: 'Tên phải có từ 1 đến 120 ký tự.', context: { label: 'tên mục tiêu hoặc checkpoint' } })
  name!: string;
}

@Injectable()
export class LocationsService {
  constructor(private readonly realtime: RealtimeGateway) {}

  list() {
    return database.query(`
      SELECT t.id, t.name,
        (SELECT count(*)::int FROM cameras c WHERE c.location_group = t.name) AS "cameraCount",
        COALESCE((
          SELECT json_agg(json_build_object('id', p.id, 'name', p.name, 'cameraCount',
            (SELECT count(*)::int FROM cameras c WHERE c.location_group = t.name AND c.checkpoint = p.name)
          ) ORDER BY p.name)
          FROM camera_checkpoints p WHERE p.target_name = t.name
        ), '[]'::json) AS checkpoints
      FROM camera_targets t ORDER BY t.name
    `);
  }

  private async write<T>(operation: (manager: EntityManager) => Promise<T>, duplicate: string, inUse: string) {
    try {
      const result = await database.transaction(async manager => {
        // Serialize with camera metadata writes and seed so linked names change atomically.
        await manager.query('SELECT pg_advisory_xact_lock(83710, 2)');
        return operation(manager);
      });
      this.realtime.locationsChanged();
      return result;
    } catch (error) {
      if (error instanceof QueryFailedError) {
        const { code } = error.driverError as { code?: string };
        if (code === '23505') throw new ConflictException({ code: 'LOCATION_NAME_EXISTS', safeMessage: duplicate });
        if (code === '23503') throw new ConflictException({ code: 'LOCATION_IN_USE', safeMessage: inUse });
      }
      throw error;
    }
  }

  private async targetName(manager: EntityManager, id: string): Promise<string> {
    const [target] = await manager.query('SELECT name FROM camera_targets WHERE id = $1', [id]);
    if (!target) throw new NotFoundException({ code: 'TARGET_NOT_FOUND', safeMessage: 'Mục tiêu không tồn tại.' });
    return target.name;
  }

  createTarget(name: string) {
    return this.write(async manager => {
      const [created] = await manager.query('INSERT INTO camera_targets(name) VALUES ($1) RETURNING id, name', [name]);
      return created;
    }, 'Tên mục tiêu đã tồn tại.', '');
  }

  updateTarget(id: string, name: string) {
    return this.write(async manager => {
      const previous = await this.targetName(manager, id);
      if (name !== previous) {
        await manager.query('UPDATE camera_targets SET name = $2 WHERE id = $1', [id, name]);
        await manager.query('UPDATE cameras SET location_group = $2 WHERE location_group = $1', [previous, name]);
      }
      return { id, name };
    }, 'Tên mục tiêu đã tồn tại.', 'Mục tiêu đang được sử dụng.');
  }

  deleteTarget(id: string) {
    return this.write(async manager => {
      await this.targetName(manager, id);
      await manager.query('DELETE FROM camera_targets WHERE id = $1', [id]);
    }, '', 'Hãy gỡ hoặc chuyển các camera và xóa các checkpoint của mục tiêu trước.');
  }

  createCheckpoint(targetId: string, name: string) {
    return this.write(async manager => {
      const target = await this.targetName(manager, targetId);
      const [created] = await manager.query(
        'INSERT INTO camera_checkpoints(target_name, name) VALUES ($1, $2) RETURNING id, name', [target, name],
      );
      return created;
    }, 'Checkpoint này đã tồn tại trong mục tiêu.', '');
  }

  changeCheckpoint(targetId: string, id: string, name?: string) {
    return this.write(async manager => {
      const target = await this.targetName(manager, targetId);
      const [checkpoint] = await manager.query('SELECT name FROM camera_checkpoints WHERE id = $1 AND target_name = $2', [id, target]);
      if (!checkpoint) throw new NotFoundException({ code: 'CHECKPOINT_NOT_FOUND', safeMessage: 'Checkpoint không tồn tại trong mục tiêu.' });
      if (name === undefined) {
        await manager.query('DELETE FROM camera_checkpoints WHERE id = $1', [id]);
        return;
      }
      if (checkpoint.name !== name) {
        await manager.query('UPDATE camera_checkpoints SET name = $2 WHERE id = $1', [id, name]);
        await manager.query('UPDATE cameras SET checkpoint = $3 WHERE location_group = $1 AND checkpoint = $2',
          [target, checkpoint.name, name]);
      }
      return { id, name };
    }, 'Checkpoint này đã tồn tại trong mục tiêu.', 'Hãy gỡ hoặc chuyển các camera khỏi checkpoint trước khi xóa.');
  }
}

@ApiTags('Mục tiêu')
@Controller('targets')
@UseGuards(DemoAccessGuard)
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get()
  @ApiOperation({ summary: 'Liệt kê mục tiêu và checkpoint' })
  list() { return this.locations.list(); }

  @Post()
  @ApiOperation({ summary: 'Thêm mục tiêu' })
  create(@Body() body: LocationName) { return this.locations.createTarget(body.name); }

  @Patch(':targetId')
  @ApiOperation({ summary: 'Đổi tên mục tiêu' })
  rename(@Param('targetId', ParseUUIDPipe) targetId: string, @Body() body: LocationName) {
    return this.locations.updateTarget(targetId, body.name);
  }

  @Delete(':targetId')
  @ApiOperation({ summary: 'Xóa mục tiêu' })
  @HttpCode(204)
  remove(@Param('targetId', ParseUUIDPipe) targetId: string) { return this.locations.deleteTarget(targetId); }

  @Post(':targetId/checkpoints')
  @ApiOperation({ summary: 'Thêm checkpoint' })
  addCheckpoint(@Param('targetId', ParseUUIDPipe) targetId: string, @Body() body: LocationName) {
    return this.locations.createCheckpoint(targetId, body.name);
  }

  @Patch(':targetId/checkpoints/:id')
  @ApiOperation({ summary: 'Đổi tên checkpoint' })
  renameCheckpoint(@Param('targetId', ParseUUIDPipe) targetId: string, @Param('id', ParseUUIDPipe) id: string, @Body() body: LocationName) {
    return this.locations.changeCheckpoint(targetId, id, body.name);
  }

  @Delete(':targetId/checkpoints/:id')
  @ApiOperation({ summary: 'Xóa checkpoint' })
  @HttpCode(204)
  removeCheckpoint(@Param('targetId', ParseUUIDPipe) targetId: string, @Param('id', ParseUUIDPipe) id: string) {
    return this.locations.changeCheckpoint(targetId, id);
  }
}
