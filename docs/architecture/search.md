<!-- summary: FTS5 全文索引怎么建的、为什么用 trigram 分词 -->

# 全文检索

## 索引表

```sql
CREATE VIRTUAL TABLE bookmarks_fts USING fts5(
  name, description, notes, url,
  content='bookmarks', content_rowid='rowid',
  tokenize='trigram'
);
```

## 为什么必须是 trigram

默认的 `unicode61` 分词器会把一整串汉字当成**一个词**。
搜「机器学习」匹配不到「机器学习很有趣」——中文场景下 `unicode61` 基本不可用。

trigram 按三字符切块，等价于子串匹配，和改造前前端 `includes()` 的行为一致。

**代价**：少于 3 个字符的查询 FTS 匹配不到。所以搜索接口对这类查询改用 LIKE 兜底
（`server/store.mjs` 的 `searchBookmarks` 里按查询长度分流）。

## 触发器同步

外部内容表（`content='bookmarks'`）靠触发器保持同步：

| 触发器 | 时机 | 关键点 |
| --- | --- | --- |
| `bookmarks_fts_ai` | INSERT | 插入新词条 |
| `bookmarks_fts_ad` | DELETE | 必须用 `'delete'` 命令带上**旧值**，否则索引里会留下无法删除的幽灵词条 |
| `bookmarks_fts_au` | UPDATE **OF** name, description, notes, url | 只在这四个列被写时同步 |

最后一条是关键：`sort_order` / `visits` 之类的更新**不该**重建 FTS 词条，
否则每次重排序都要把整库索引重写一遍。

## 相关文档

- [data-model.md](data-model.md) —— 表结构
- [接口清单](../api/generated/openapi.json) —— `GET /api/search` 的参数
