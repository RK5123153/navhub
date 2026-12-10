<!-- summary: 有哪些表、装什么、关键约束与容易踩的坑 -->

# 数据模型

SQLite 单文件，WAL 模式，外键约束**显式打开**（SQLite 默认关闭，脏数据会被默认接受）。

## 表一览

| 表 | 装什么 | 要点 |
| --- | --- | --- |
| `bookmarks` | 收藏 | `url_norm` 用**部分唯一索引**（`WHERE deleted_at IS NULL`） |
| `categories` | 两级分类 | `parent_id` 指向父分类；删分类时其下收藏移入兜底分类「未分类」 |
| `tags` / `bookmark_tags` | 标签与关联 | `tags.name` 用 `COLLATE NOCASE` 唯一，标签去重大小写不敏感 |
| `bookmarks_fts` | FTS5 全文索引 | 外部内容表 + 触发器同步，见 [search.md](search.md) |
| `settings` | 主题、单词进度、首页模块等 | key/value |
| `sessions` | 登录会话 | 落库而非内存：服务重启不该把人踢回登录页 |
| `snapshots` | 快照元信息 | `kind`（base / delta / full-db）、`chain`（manual / auto）、`base_id` |
| `words` / `word_progress` | 词库与复习进度 | 阶段 5 才会真正填满 |
| `visit_log` | 访问记录 | 缓存类，可随时清 |
| `favicon_cache` | 图标缓存 | 含负缓存（抓不到也记一条，避免反复抓） |
| `quotes` | 每日一句语料 | 目前是静态数据 |
| `themes` | 主题 | 阶段 6 才会真正用起来 |

## 三个容易踩的坑

### 判重为什么用部分唯一索引

```sql
CREATE UNIQUE INDEX idx_bm_url_norm ON bookmarks(url_norm) WHERE deleted_at IS NULL;
```

阶段 2 引入回收站（软删除）后，被删掉的收藏**仍然占着这一行**。
表级 UNIQUE 会让「删掉再添加同一个网址」直接失败，而那是正常操作。
所以唯一性只在「未进回收站」的收藏之间生效。

### 标签 id 不能照抄

`tags.id` 是自增列。写死 id 会让 `sqlite_sequence` 与实际内容脱节，下一次插入就可能撞号。
所以恢复数据时按**名称**重新插入标签，再把旧 id 映射到新 id（见 `server/store.mjs` 的 `importFromDatabase`）。

### 手动顺序是全局一条序列

不是每个分类一条。拖拽排序、导入物化、回滚三处都依赖这一点：
`reindexAll` 按 `sort_order, created_at, id` 重排为 `0..n-1`。
改这个会在多处受影响，动手前先读 `server/store.mjs` 里的 `reindexAll`。

## 相关文档

- [overview.md](overview.md) —— 模块职责与边界规则
- [search.md](search.md) —— FTS5 索引表与触发器
- [snapshots.md](snapshots.md) —— 快照怎么存这些表
