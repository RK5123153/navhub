-- 002_snapshot_incremental.sql · 快照改增量存储
--
-- 旧版快照是「每次存一份完整的 .db 副本」（上限 20 份）。新版改成
-- 「一个共享基座（全量）+ 每份快照一份增量」，理由见 server/snapshots.mjs。
--
-- 新增三列：
-- - kind:   'base'（共享基座，界面上不显示） | 'delta'（增量快照） | 'full-db'（旧格式）
-- - chain:  'manual' | 'auto' | 'base' —— 手动与自动快照分开计数用
-- - base_id: 增量所属基座的 id
--
-- 旧行的 kind 默认 'full-db'：它们是 .db 全量副本，恢复走旧路径（importFromDatabase），
-- 不受新机制影响，也不会被自动改写成增量。

ALTER TABLE snapshots ADD COLUMN kind TEXT NOT NULL DEFAULT 'full-db';
ALTER TABLE snapshots ADD COLUMN chain TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE snapshots ADD COLUMN base_id TEXT;
