import { database } from './database';

async function main() {
  const operation = process.argv[2];
  if (operation !== 'run' && operation !== 'revert') throw new Error('Thao tác cập nhật cấu trúc dữ liệu không hợp lệ.');
  database.setOptions({ migrationsRun: false });
  await database.initialize();
  try {
    if (operation === 'run') await database.runMigrations();
    else await database.undoLastMigration();
  } finally {
    await database.destroy();
  }
}

void main().catch(() => {
  console.error('Không thể cập nhật cấu trúc dữ liệu. Hãy kiểm tra kết nối PostgreSQL và lịch sử cập nhật.');
  process.exitCode = 1;
});
