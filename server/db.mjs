import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));

/**
 * 打开数据库并设置 PRAGMA。
 *
 * 为什么 WAL：读写并发时读者不会被写者阻塞。局域网多设备同时刷新首页时，
 * 一个设备在写（点收藏），其他设备在读（拉 bootstrap）不该互相等待。
 *
 * foreign_keys 必须显式打开：SQLite 默认**关闭**外键约束，
 * 也就是说「收藏指向不存在的分类」这种脏数据会被默认接受。
 */
export function openDatabase(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA synchronous = NORMAL');
  return db;
}

/**
 * 按序执行迁移脚本，已执行的记录在 `_migrations` 表里。
 *
 * 迁移文件必须**只增不改**：已执行过的脚本永远不会再跑一遍，
 * 改了旧脚本只会让「已部署的库」和「新建的库」结构不一致。
 */
export function runMigrations(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS _migrations (id TEXT PRIMARY KEY, applied_at INTEGER NOT NULL)',
  );
  const dir = join(HERE, 'migrations');
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.sql'))
    .sort();
  const applied = new Set(
    db.prepare('SELECT id FROM _migrations').all().map((row) => row.id),
  );
  for (const file of files) {
    if (applied.has(file)) {
      continue;
    }
    db.exec('BEGIN');
    try {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.prepare('INSERT INTO _migrations (id, applied_at) VALUES (?, ?)').run(file, Date.now());
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw new Error(`迁移 ${file} 失败：${error.message}`);
    }
  }
  return files.length;
}

/**
 * 事务助手：成功提交，失败回滚。
 *
 * node:sqlite 没有内建的事务包装，必须手写。这里统一在一处收口，
 * 免得每条写路径各写一遍 BEGIN/COMMIT，漏掉其中一个分支。
 */
export function transaction(db, fn) {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // 回滚本身失败（连接已断）时保留原始错误：那才是根因。
    }
    throw error;
  }
}

/**
 * 生成带前缀的本地唯一 id。
 * 用时间戳 + 随机串而非 crypto.randomUUID，兼容非 HTTPS 环境（局域网访问时不可用）。
 */
export function createId(prefix) {
  const random = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}
