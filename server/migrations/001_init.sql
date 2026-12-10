-- 001_init.sql · NavHub 主数据模型
--
-- 与方案文档 §5 的差异（都记在这里，免得后来的人对着文档找不到对应）：
-- 1. `url_norm` 不再用表级 UNIQUE，而是用**部分唯一索引**（`WHERE deleted_at IS NULL`）。
--    原因：阶段 2 引入回收站（软删除）后，被删掉的收藏仍占着这一行。
--    表级 UNIQUE 会让「删除后重新添加同一个网址」直接失败，而这是正常操作。
-- 2. `tags.name` 用 `COLLATE NOCASE` 做唯一：前端的标签去重也是大小写不敏感的，
--    两边口径必须一致，否则会出现「AI」和「ai」两个几乎相同的标签。
-- 3. 一次建齐方案 §5 的全部列（含 notes / inbox / link_status / visit_log）。
--    这些列在阶段 0 全部保持默认值，UI 行为与改造前完全一致；
--    但把它们一次建好，避免后面每个阶段都改一遍表结构。

CREATE TABLE IF NOT EXISTS categories (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  parent_id  TEXT REFERENCES categories(id)
);

CREATE TABLE IF NOT EXISTS bookmarks (
  id              TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  url             TEXT NOT NULL,
  url_norm        TEXT NOT NULL,
  description     TEXT NOT NULL DEFAULT '',
  notes           TEXT NOT NULL DEFAULT '',
  category_id     TEXT NOT NULL REFERENCES categories(id),
  favorite        INTEGER NOT NULL DEFAULT 0,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  visits          INTEGER NOT NULL DEFAULT 0,
  last_visited_at INTEGER NOT NULL DEFAULT 0,
  created_at      INTEGER NOT NULL,
  updated_at      INTEGER NOT NULL,
  deleted_at      INTEGER,
  inbox           INTEGER NOT NULL DEFAULT 0,
  link_status     INTEGER,
  link_checked_at INTEGER
);

-- 部分唯一索引：只在「未进回收站」的收藏之间判重。
CREATE UNIQUE INDEX IF NOT EXISTS idx_bm_url_norm
  ON bookmarks(url_norm) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_bm_category ON bookmarks(category_id);
CREATE INDEX IF NOT EXISTS idx_bm_deleted  ON bookmarks(deleted_at);
CREATE INDEX IF NOT EXISTS idx_bm_inbox    ON bookmarks(inbox);
CREATE INDEX IF NOT EXISTS idx_bm_sort     ON bookmarks(sort_order);

CREATE TABLE IF NOT EXISTS tags (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE IF NOT EXISTS bookmark_tags (
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  tag_id      INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (bookmark_id, tag_id)
);

-- 全文检索：name / description / notes / url 走 FTS5，content 复用主表。
--
-- 用 trigram 分词器而不是默认的 unicode61：默认分词器把一整串汉字当成**一个词**，
-- 搜「机器学习」就匹配不到「机器学习很有趣」——中文场景下 unicode61 基本不可用。
-- trigram 按三字符切块，等价于子串匹配，和改造前前端 `includes()` 的行为一致。
-- 代价：少于 3 个字符的查询 FTS 匹配不到，搜索接口对这类查询改用 LIKE 兜底。
CREATE VIRTUAL TABLE IF NOT EXISTS bookmarks_fts USING fts5(
  name, description, notes, url,
  content='bookmarks', content_rowid='rowid',
  tokenize='trigram'
);

-- FTS5 的外部内容表必须靠触发器同步：
-- 删除要用 'delete' 命令带上**旧值**，否则索引里会留下无法删除的幽灵词条。
CREATE TRIGGER IF NOT EXISTS bookmarks_fts_ai AFTER INSERT ON bookmarks BEGIN
  INSERT INTO bookmarks_fts(rowid, name, description, notes, url)
  VALUES (new.rowid, new.name, new.description, new.notes, new.url);
END;

CREATE TRIGGER IF NOT EXISTS bookmarks_fts_ad AFTER DELETE ON bookmarks BEGIN
  INSERT INTO bookmarks_fts(bookmarks_fts, rowid, name, description, notes, url)
  VALUES ('delete', old.rowid, old.name, old.description, old.notes, old.url);
END;

-- 只在这四个列被写时同步：sort_order / visits 之类的更新不该重建 FTS 词条，
-- 否则每次重排序都要把整库索引重写一遍。
CREATE TRIGGER IF NOT EXISTS bookmarks_fts_au AFTER UPDATE OF name, description, notes, url ON bookmarks BEGIN
  INSERT INTO bookmarks_fts(bookmarks_fts, rowid, name, description, notes, url)
  VALUES ('delete', old.rowid, old.name, old.description, old.notes, old.url);
  INSERT INTO bookmarks_fts(rowid, name, description, notes, url)
  VALUES (new.rowid, new.name, new.description, new.notes, new.url);
END;

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 会话表。
--
-- 为什么落库而不是放内存：服务重启（升级、改配置）不该把用户踢回登录页。
-- 手机端的用户尤其难受——每次后端更新都要重新输一次口令。
-- 代价是会话在重启后仍然有效，最长 7 天；这是可接受的，
-- 因为它只在同一个局域网内、且要拿到 HttpOnly Cookie 才行。
CREATE TABLE IF NOT EXISTS sessions (
  token      TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS words (
  id         INTEGER PRIMARY KEY,
  lang       TEXT NOT NULL,
  word       TEXT NOT NULL,
  phonetic   TEXT,
  accent     TEXT,
  pos        TEXT,
  meaning    TEXT NOT NULL,
  example    TEXT,
  example_zh TEXT,
  freq_rank  INTEGER,
  UNIQUE (lang, word)
);

CREATE TABLE IF NOT EXISTS word_progress (
  word_id          INTEGER PRIMARY KEY REFERENCES words(id) ON DELETE CASCADE,
  mastered         INTEGER NOT NULL DEFAULT 0,
  next_review_at   INTEGER,
  review_stage     INTEGER NOT NULL DEFAULT 0,
  last_reviewed_at INTEGER
);

CREATE TABLE IF NOT EXISTS quotes (
  id     INTEGER PRIMARY KEY,
  zh     TEXT NOT NULL,
  en     TEXT,
  source TEXT
);

CREATE TABLE IF NOT EXISTS favicon_cache (
  domain     TEXT PRIMARY KEY,
  mime       TEXT NOT NULL,
  bytes      BLOB NOT NULL,
  fetched_at INTEGER NOT NULL,
  failed_at  INTEGER
);

CREATE TABLE IF NOT EXISTS themes (
  id           TEXT PRIMARY KEY,
  name         TEXT NOT NULL,
  builtin      INTEGER NOT NULL DEFAULT 0,
  tokens       TEXT NOT NULL,
  installed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS snapshots (
  id             TEXT PRIMARY KEY,
  created_at     INTEGER NOT NULL,
  reason         TEXT NOT NULL,
  bookmark_count INTEGER NOT NULL,
  category_count INTEGER NOT NULL,
  file_path      TEXT NOT NULL,
  bytes          INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS visit_log (
  id         INTEGER PRIMARY KEY,
  bookmark_id TEXT NOT NULL REFERENCES bookmarks(id) ON DELETE CASCADE,
  visited_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_visit_time ON visit_log(visited_at);
CREATE INDEX IF NOT EXISTS idx_visit_bookmark ON visit_log(bookmark_id);
