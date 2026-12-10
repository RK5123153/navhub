# 拾页 NavHub · 数据保存与迁移技术方案

> ⚠️ **本文已作废，仅作历史参考。**
> 它建立在「零后端 + 数据躺在 localStorage 的 5MB 配额里」这个前提之上，
> 那些结论（配额估算、压缩、快照预算淘汰、剪贴板迁移码）在换成服务端 SQLite 后**全部失效**。
> 当前有效的实施方案见 [`plans/`](../plans/)；当前架构见 [`README.md`](../README.md)。
> **不要按本文实现。**

| 项目信息 | 内容 |
| --- | --- |
| 文档类型 | 技术方案 + 任务分解（对应增量 PRD） |
| 上游输入 | `docs/product/prd-increment-data-and-features.md`（698 行） |
| 架构师 | 高见远（Gao） |
| 技术栈（不变） | Vite 6 + React 18 + TypeScript(strict) + Tailwind 3 + lucide-react |
| 架构前提 | **零后端、零网络请求**；全部数据在 localStorage |
| 本文范围 | 仅设计与任务分解，**不含业务实现代码** |

---

## 0. 先看结论（TL;DR）

1. **🔴 最重要的一条：主理人裁决的 Q1「保留最近 10 份快照」在最坏情况下不可达。**
   实测三档数据熵后：2000 条库的单份快照，高熵（最坏）占配额 **10.4%** → 10 份 = 104%，不可达；
   中熵（典型真实数据）占 **4.7%** → 10 份 = 47%，可达；低熵占 **2.9%** → 可达。
   → **快照改为「预算驱动」而非「份数驱动」**：份数是预算的*结果*，不是*输入*。
   该方案对两种熵**均成立**，且天然自愈（数据变多/变"贵"时自动降档，不会某天突然保存失败）。详见 §2.4。
2. **MAX_BOOKMARKS 建议维持 2000，不放宽。** 放宽上限会直接挤压快照预算，二者是**零和**关系（§2.5）。
   P0-5 的真正修法不是改数字，而是**把「条数校验」换成「容量校验」**（§2.6），这才是往返断裂的根治手段。
3. **必须引入压缩。** 高熵最坏情况下不压缩 2000 条只能存 1 份快照（压缩后 3 份，典型 mid 档可达 8 份）。压缩用浏览器原生 `CompressionStream`，**零新增依赖**。
4. **`useMasteredWords` 落盘语义不一致必须修**（§8.3）：统一到 `commit` 的「先落盘后更新内存」，备份才可信。
5. **零新增第三方依赖。** 本方案全部用浏览器原生 API 实现。
6. **硬性不变量（主理人已确认）**：**任何能从本应用导出的状态，导出后必须能原样导入成功。**

---

## 1. 实现方案总览

### 1.1 核心技术挑战

| # | 挑战 | 难点本质 | 本方案解法 |
| --- | --- | --- | --- |
| C1 | **快照 × 数据量 撑爆 localStorage** | 全量快照的体积与主数据同量级，N 份即 N 倍 | 压缩 + 预算驱动淘汰（§2.4） |
| C2 | **往返断裂**（导出能导出、导入导不进） | 两处上限校验不一致，且 UI 无拆分功能 | 校验维度从「条数」改为「容量」（§2.6） |
| C3 | **导出只覆盖 1/4 资产** | 备份格式与 store 结构耦合 | 新增 `navhub-backup` 包装格式 + 向后兼容探测（§3.2） |
| C4 | **两个 store 落盘语义不一致** | 单词进度可能「内存新、磁盘旧」，快照拍到脏数据 | 统一到 commit 语义（§8.3） |
| C5 | **压缩是异步的，与 commit 同步语义冲突** | `CompressionStream` 是 Promise | 快照写入本就允许失败不阻塞（PRD AC7），异步化可接受；回滚读取亦异步（§1.3） |
| C6 | **损坏备份只写不读** | 无读取入口 | 原始字符串下载，不做任何加工（§3.5） |
| C7 | **合并导入的判重与分类映射** | 跨设备 id 必然不同 | 判重键 = `normalizeUrl` 结果；分类按「名称+父名」路径匹配（§3.4） |

### 1.2 框架与库选型

**结论：零新增第三方依赖。** 全部能力用浏览器原生 API：

| 能力 | 选型 | 理由 |
| --- | --- | --- |
| 压缩/解压 | 原生 `CompressionStream('gzip')` / `DecompressionStream` | Baseline Widely Available（Chrome 80+ / Firefox 113+ / Safari 16.4+）。引入 pako 约 +15KB gzip 且需处理同步/异步差异，原生 API 零成本 |
| 二进制↔文本 | 原生 `btoa` / `atob` + 分块 `String.fromCharCode` | 快照需存为字符串。**必须分块**（每块 ≤8192 字节），否则大数组 `apply` 会栈溢出 |
| 存储占用估算 | 遍历 `localStorage` 累加 `(key.length + value.length) * 2` | 这是浏览器实际计费口径，比 `Blob.size` 更准（后者按 UTF-8） |
| 剪贴板 | 原生 `navigator.clipboard.writeText` | 零依赖；需降级到 `document.execCommand` 兜底 |
| 差异/合并 | 自研纯函数（`src/utils/diff.ts`） | 逻辑简单且需精确控制语义，不值得引库 |
| 二维码 | **不引入**（按 Q4 裁决降级 P1） | 唯一候选依赖，本次不做 |

> **为何不用 IndexedDB 存快照？** 它容量大得多，但：① 异步 API 与现有同步 `commit` 语义冲突，需要第二套持久层（违反「复用而非重写」硬约束）；② 隐私模式下同样可能被清空；③ 引入跨存储的一致性问题（快照在 IDB、主数据在 LS，回滚时可能出现半成功）。本方案坚持单存储。

### 1.3 架构模式

保持现有 **Hook 状态层 + 纯函数工具层 + 展示组件** 的三层结构，不引入新模式：

```
展示层   ImportExport / SettingsPage / DataSafetyPanel / ImportPreviewDialog / SnapshotListDialog
           ↓ 只通过 props 回调触发动作，不直接碰 localStorage
状态层   useBookmarks（既有，扩展） / useMasteredWords（改造） / useSnapshots（新增）
           ↓ 统一走「先落盘成功 → 再更新内存」
工具层   parse.ts（既有，扩展） / storage.ts / backup.ts / snapshot.ts / compress.ts / diff.ts / migrate-code.ts
```

**关键架构约束（必须遵守）**：
- 所有写 localStorage 的路径**只能**经过 `storage.ts` 的封装，不允许组件直接调 `localStorage.setItem`。
- 快照是**旁路数据**，其写入失败**绝不能**阻塞主流程（PRD P0-1 AC7）。
- 快照写入异步（因压缩），但**主数据写入保持同步**，`commit` 语义不变。

---

## 2. 容量预算（最高优先级）

> 本节所有数字均为**实测**，非估算。测量方法：用 esbuild 打包真实 `src/data/seed.ts` 与 `src/utils/id.ts`，
> 在 Node 22 下序列化真实 Bookmark 对象；压缩比用 Node `zlib.gzipSync(level 9)` 实测。
> 测量脚本为临时文件，已删除，不进入项目。

### 2.1 localStorage 实际约束

| 项 | 数值 | 说明 |
| --- | --- | --- |
| 名义配额 | 5 MiB / origin | HTML 规范要求「至少」5MB；Chrome/Firefox/Safari 实测均为 5 MiB 本地存储 |
| 计费口径 | **`(key.length + value.length) × 2` 字节** | 字符串以 **UTF-16** 存储，1 字符 = 2 字节；**不是** UTF-8 字节数 |
| 可用字符数 | **2,621,440 字符** | 5,242,880 ÷ 2 |
| 关键陷阱 | 中文 1 字 = 1 字符 = **2 字节** | 用 `Blob.size`（UTF-8，中文 3 字节）估算会**高估**占用 → 面板显示偏悲观；必须用 length×2 |

**实测验证**：`{"a":1}` 存 7 字符 = 14 字节，而非 5 字节。这是 §2.8 面板估算函数的唯一正确实现。

### 2.2 单条收藏 / 单个分类实测字节数

**单条收藏 JSON 体积（实测）**：

| 形态 | 字符数 | 字节 | 说明 |
| --- | --- | --- | --- |
| 字段骨架（全字段名+空值） | 184 | 368 B | **固定开销**，任何收藏都逃不掉 |
| 最小（无描述无标签） | 198 | 396 B | 骨架 + 极短 name/url |
| 典型（中文描述+2标签+访问数） | 262 | 524 B | 种子数据的典型形态 |
| 重度（长URL+长中文描述+8标签） | 489 | 978 B | 用户认真写备注的上限形态 |

**高熵随机数据 2000 条样本的分布**（每条 name/url/description/tags 均随机生成，避免重复数据压低均值）：

```
最小 208 / 中位 255 / 平均 260.8 / P95 321 / 最大 346 字符
```

**加权平均（60% 典型 + 30% 重度 + 10% 最小）= 324 字符**

> **规划值取 300 字符/条**（≈600 字节）。理由：低于加权平均 324（留出余量），高于高熵均值 261（不乐观）。
> 若未来做 P2-4「收藏备注/摘录」，单条会涨到 2000+ 字符，**必须重新走本预算**。

#### 2.2.1 三档数据熵：单条体积差异不大，但压缩后差异巨大

> ⚠️ **方法论修正（主理人复测后确认）**：我最初的测算样本是**全随机字符串**（name/url/description/id 全部随机字符），
> 属于**最坏情况**，不是典型情况。真实收藏库具有高重复度：name 是「GitHub」「知乎」这类短串，
> url 有大量公共前缀，description 多为短中文甚至为空，categoryId 高度重复，tags 大量为空数组。

**单条 JSON 体积（三档实测）**：

| 档位 | 最小 | 中位 | 平均 | P95 | 最大 |
| --- | --- | --- | --- | --- | --- |
| **low**（真实站点名 + 短/空描述 + 多空标签） | 185 | 205 | 206.5 | 230 | 251 |
| **mid**（真实站点名 + 变化的中文描述） | 189 | 227 | 227.6 | 256 | 280 |
| **high**（全随机字符，= 原测算口径） | 208 | 255 | 260.8 | 321 | 346 |

**关键洞察：单条体积三档只差 26%（206→261 字符），但压缩后差 3.6 倍**（见 §2.4）。
原因：gzip 靠**重复模式**压缩。真实数据里 categoryId 重复几十次、url 前缀相同、description 整句复用，
这些冗余被 LZ77 字典吃掉；全随机数据没有冗余可压。

> **结论**：容量预算必须按**三档**给出，不能只给一档。高熵档用作**容量下限保证**
> （"无论用户数据多不可压缩，至少能存 N 份"），中熵档用作**用户实际看到的典型份数**。

**单个分类**：最小 67 / 典型 **74 字符**（148 字节）。规划值取 74。

**分类数量**：按 1:12 估算（每分类约 12 条收藏），与种子数据 46 条/26 分类的 1:1.8 相比更保守。

**已掌握单词**：词库实测仅 **49 个单词**（`src/data/words.ts`），全掌握 JSON ≈ **640 字符**（1.3 KB）。可忽略。
> ⚠️ 修正一个可能的误判：不是「几百个单词」，是 49 个。单词进度对容量的压力为零。

**主题**：`'dark'` / `'light'` = 5~6 字符，可忽略。

### 2.3 主数据占用 vs 收藏数

| 收藏数 | 分类数 | 主数据字符 | 体积 | 占配额 |
| --- | --- | --- | --- | --- |
| 500 | 42 | 153,828 | 300 KB | 5.9% |
| 1,000 | 84 | 306,936 | 599 KB | 11.7% |
| **2,000** | 167 | **613,078** | **1.17 MiB** | **23.4%** |
| 3,000 | 250 | 919,220 | 1.75 MiB | 35.1% |
| 5,000 | 417 | 1,531,578 | 2.92 MiB | 58.4% |
| 7,500 | 625 | 2,296,970 | 4.39 MiB | 87.6% |

### 2.4 🔴 快照容量预算：核心结论（三档熵对照）

> **方法论说明（必读）**：本节按**三档数据熵**给出数字。原测算样本为全随机字符串（= high 档，最坏情况），
> 经主理人复测指出后已补齐 mid / low 两档。三档构造方式见 §附录 B，均可复现。
> **容量下限保证**看 high 档；**用户实际看到的典型份数**看 mid 档。

**gzip 压缩比实测（level 9，三档）**：

| 规模 | 档位 | JSON 字符 | gzip 字节 | gzip/原始 | **gzip+base64 落盘字符** | 占配额 |
| --- | --- | --- | --- | --- | --- | --- |
| 500 | low | 108,593 | 15,265 | **0.135** | 20,554 | 0.8% |
| 500 | mid | 119,079 | 24,064 | **0.179** | 32,286 | 1.2% |
| 500 | high | 134,506 | 51,687 | **0.305** | 69,116 | 2.6% |
| 1,000 | low | 215,961 | 28,977 | 0.128 | 38,836 | 1.5% |
| 1,000 | mid | 237,169 | 46,724 | 0.174 | 62,499 | 2.4% |
| 1,000 | high | 268,137 | 103,059 | 0.304 | 137,612 | 5.2% |
| **2,000** | **low** | 433,235 | 56,344 | **0.124** | **75,326** | **2.9%** |
| **2,000** | **mid** | 475,378 | 91,660 | **0.170** | **122,414** | **4.7%** |
| **2,000** | **high** | 536,956 | 203,523 | **0.299** | **271,564** | **10.4%** |
| 3,000 | low | 650,509 | 84,076 | 0.123 | 112,302 | 4.3% |
| 3,000 | mid | 713,880 | 136,935 | 0.169 | 182,780 | 7.0% |
| 3,000 | high | 805,445 | 305,297 | 0.298 | 407,263 | 15.5% |

> **两个关键认知**：
> 1. **base64 会吃掉一部分压缩收益**：gzip 压到 0.30（high 档），但 base64 放大 ×1.333，
>    最终在 localStorage 口径下收益约 0.50 而非 0.30。
> 2. **数据熵对压缩比的影响远大于对原始体积的影响**：原始 JSON 三档只差 24%（433K→537K 字符），
>    但压缩比从 0.124 到 0.299，**压缩后体积差 3.6 倍**。这是三档必须分开列的根本原因。

**单份快照占用（store + words + theme + meta，已压缩）**：

| 收藏数 | low | mid（典型） | high（最坏） |
| --- | --- | --- | --- |
| 500 | 40 KB / 0.8% | **63 KB / 1.2%** | 135 KB / 2.6% |
| 1,000 | 76 KB / 1.5% | **122 KB / 2.4%** | 269 KB / 5.2% |
| **2,000** | 147 KB / 2.9% | **239 KB / 4.7%** | **530 KB / 10.4%** |
| 3,000 | 219 KB / 4.3% | **357 KB / 7.0%** | 795 KB / 15.5% |

**快照预算 = 配额的 40% = 1,048,576 字符 = 2.00 MiB**（沿用 PRD P0-1 AC6）

**预算内可存份数（三档对照）**：

| 收藏数 | low | **mid（典型）** | high（最坏） | 「10 份」是否可达 |
| --- | --- | --- | --- | --- |
| 500 | 51 份 | **32 份** | 15 份 | ✅ 三档均可达（触及 10 份上限） |
| 1,000 | 27 份 | **16 份** | 7 份 | ✅ low/mid 可达；high 降档至 7 |
| **2,000** | 13 份 | **8 份** | **3 份** | ⚠️ **low/mid 可达；high 不可达** |
| 3,000 | 9 份 | **5 份** | 2 份 | ❌ 三档均降档 |

**结论措辞（修正后）**：

> 「10 份」**在最坏情况（高熵数据）下不可达，典型数据下可达**；**预算驱动方案对两种情况均成立**。
> - 典型用户（mid 档）2000 条库可存 **8 份**，接近满额；
> - 最坏情况（high 档，描述很长且互不重复）2000 条库降档至 **3 份**，但「导入前」快照永不淘汰，安全网完整。

### 2.4.1 结论：快照保留策略

**采纳「预算驱动 + 份数上限双约束」（主理人已裁决）：**

```
保留份数 = min( MAX_SNAPSHOT_COUNT (=10),            // 份数硬上限，防小库无限堆积
               floor( SNAPSHOT_BUDGET_CHARS / 单份实际压缩后字符数 ) )   // 预算约束

且：任何情况下至少保留 1 份「导入前」快照（若存在）
```

| 库规模 | low 档 | **mid 档（典型）** | high 档（最坏） | 用户感知 |
| --- | --- | --- | --- | --- |
| ≤ 500 条 | 10 份 | **10 份** | 10 份 | 三档均触及份数上限，与 PRD 预期一致 |
| 1,000 条 | 10 份 | **10 份** | 7 份 | 典型用户拿满额；仅高熵库降档 |
| 2,000 条 | 10 份 | **8 份** | 3 份 | 典型用户接近满额；高熵大库需 UI 诚实说明 |
| 3,000 条 | 9 份 | **5 份** | 2 份 | 需 UI 诚实说明 |

> 注：500 / 1000 条的 low、mid 档实际可存 51 / 27 份与 32 / 16 份（见 §2.4），
> 但被 `MAX_SNAPSHOT_COUNT = 10` 硬上限截断 —— 这是**有意设计**，防止小库无限堆积。

**为什么这是正确取舍**：
- 「导入前」快照是**唯一真正重要**的（用户误导入/误恢复预置后唯一的救命稻草），它**永不淘汰**；
- 「每日自动」快照价值随时间衰减，是**可牺牲**的；
- 典型用户 2000 条库仍有 **8 份**；即使最坏情况降至 3 份，「导入前」+「回滚前」快照也足以覆盖 PRD P0-1 AC1/AC4 的验收要求；
- **UI 必须诚实**：快照列表底部常驻说明「快照最多占用约 2 MB，超出时自动清理最旧的『每日自动』快照」，
  并显示**当前实际可保留份数**。不能让用户以为有 10 份结果只找到 3 份。
  但也**不要**把典型情况渲染成"永远只有 3 份" —— 那会误导用户对数据安全的信心。

### 2.4.2 淘汰优先级（严格顺序）

```
1. 最旧的「每日自动」快照          ← 最先淘汰
2. 最旧的「回滚前」快照            ← 次之
3. 最旧的「导入前」快照            ← 仅当预算仍超且无 1/2 类可淘汰时
4. 若全部为「导入前」且仍超预算 → 保留最新的 1 份，淘汰其余，并 toast 告知用户
```

**每次写入新快照前**先跑一次淘汰，**写入后**再校验一次（因压缩后实际大小可能超预期）。

### 2.4.3 极端场景：历史超限库（>2000 条）

存量用户可能已有 5000 条（因 `addBookmark` 从不校验）。此时（按 high 档最坏情况）：

| 场景 | 结果 |
| --- | --- |
| 5000 条库 + 0 快照 | 2.92 MiB = 58% ✅ |
| 5000 条库 + 1 压缩快照 | 4.38 MiB = 88% ⚠️ 但可行 |
| 5000 条库 + 2 压缩快照 | 5.84 MiB = 117% ❌（预算驱动会自动淘汰到 1 份） |

**设计保证**：**导入/回滚前，若主数据写入可能超限，先清空全部快照**（它们是旁路数据，主数据优先）。
实测：5000 条库清空快照后写入需 2.92 MiB，剩余 1.58 MiB → **写入可行** ✅。
理论最大可导入收藏数（快照全清、留 10% 余量）≈ **7,860 条**。

### 2.5 MAX_BOOKMARKS 决策：维持 2000

**放宽上限与快照份数是零和关系**（都吃同一份 5 MiB）。三档下的快照份数：

| MAX_BOOKMARKS | 主数据占配额 | low 档份数 | **mid 档（典型）** | high 档（最坏） | 总占用（high 档满配） |
| --- | --- | --- | --- | --- | --- |
| **2000** | 23.4% | 14 份 | **8 份** | 3 份 | 54% |
| 3000 | 35.1% | 9 份 | **5 份** | 2 份 | 66% |
| 3400 | 39.7% | 8 份 | 5 份 | 2 份 | 75% |
| 4000 | 46.7% | 7 份 | 4 份 | 1 份 | 67% |

**维持 `MAX_BOOKMARKS = 2000`，理由**：
1. 2000 条已远超个人导航站的实际需求（种子数据 46 条，2000 是其 43 倍）；
2. 放宽到 3000 会把典型用户（mid 档）的快照从 8 份砍到 5 份 —— **牺牲数据安全去换容量，不划算**；
3. P0-5 的用户痛点是「导不回来」，不是「存不下」。**修好往返一致性即可完全解决该痛点，不需要改数字**；
4. 2000 条满库 + 快照，high 档最坏情况总占用 54%，留有 46% 余量应对数据波动与浏览器实现差异。

> **若未来确实需要放宽**，可接受的最大值是 **3000**（high 档总占用 66%，仍安全），
> 但必须在 UI 明确「收藏越多，可保留的快照越少」。**不建议超过 3000。**

### 2.6 🔴 P0-5 根治方案：把「条数校验」换成「容量校验」

**问题本质**：`addBookmark` 不校验条数，`parseStoreJson` 校验条数 → 不一致 → 往返断裂。

**两种修法对比**：

| 方案 | 做法 | 评价 |
| --- | --- | --- |
| A（表层） | 两处都用 `MAX_BOOKMARKS` | 修好了不一致，但**存量超限用户仍被锁死**（他们本地已有 2001+ 条，导出后导入仍被拒） |
| **B（根治，推荐）** | `addBookmark` 校验 `MAX_BOOKMARKS`（软上限）；**导入改为容量校验**（估算写入后占用 ≤ 预算才允许），条数超限只**警告不拒绝** | **往返不变量对所有用户成立**，包括存量超限用户 |

**方案 B 的不变量（硬性）**：

> **任何能从本应用导出的状态，导出后必须能原样导入成功。**

实现要点：
1. `parseStoreJson(text, { enforceLimits })` 的 `enforceLimits` **保留**，但语义收窄为「单条字段级校验」（URL 长度、标签数/长度），**移除条数校验**。
2. 新增 `estimateStoreChars(store)` 与导入期容量校验：若 `主数据估算 + 现有快照 > 配额 × 0.9` → 拒绝导入并给出**可执行文案**。
3. 导入条数 > `MAX_BOOKMARKS` → **不拒绝**，仅在结果摘要中提示「导入 N 条，超过建议上限 2000 条，建议清理」。
4. `addBookmark` 新增 `MAX_BOOKMARKS` 校验，超限时返回 `false` + 友好提示「已达 2000 条上限，请先清理或导出备份」。
5. **UI 新增与导入校验引用同一个常量**（Q3 裁决），但**导入不再因条数拒绝** —— 这是与 Q3 字面要求的唯一偏离，理由见下。

> **⚠️ 需主理人确认的偏离**：Q3 要求「UI 新增与导入校验必须引用同一个上限常量」。
> 本方案让 `addBookmark` 引用 `MAX_BOOKMARKS`，但导入**不因条数拒绝**（改容量校验）。
> 理由：若导入也按 `MAX_BOOKMARKS` 拒绝，**存量超限用户（本地已有 2001+ 条）导出后仍然导不回来**，P0-5 的用户痛点没有真正解决。
> 「同一个常量」的精神是**消除不一致**，方案 B 用「容量」这个唯一真实约束统一了两处，比「同一个数字」更彻底。

### 2.7 容量预算汇总表（最终数字）

| 常量名 | 建议值 | 推导 |
| --- | --- | --- |
| `MAX_BOOKMARKS` | **2000**（维持） | §2.5；主数据 23.4% 配额 |
| `SNAPSHOT_BUDGET_CHARS` | **1,048,576**（2.00 MiB） | 配额 40%（PRD AC6） |
| `MAX_SNAPSHOT_COUNT` | **10** | 份数硬上限（小库防堆积） |
| `MIN_SNAPSHOT_COUNT` | **1** | 至少保 1 份「导入前」 |
| `MAIN_DATA_BUDGET_CHARS` | **1,048,576**（2.00 MiB） | 配额 40%，导入容量校验用 |
| `STORAGE_WARN_RATIO` | **0.80**（4.00 MiB） | PRD P0-6 AC2 黄色预警 |
| `STORAGE_DANGER_RATIO` | **0.95**（4.75 MiB） | PRD P0-6 AC2 红色高危 |
| `MIGRATE_CODE_WARN_CHARS` | **400,000** | 超过则 UI 建议改用文件（≈1500 条） |
| `QUOTA_CHARS` | **2,621,440** | 5 MiB ÷ 2 |

**总占用验算（2000 条满库，high 档最坏情况）**：主数据 23.4% + 3 份 × 10.4% = **54.6%** ≤ 80% 预警线 ✅
**总占用验算（2000 条满库，mid 档典型情况）**：主数据 23.4% + 8 份 × 4.7% = **61.0%** ≤ 80% 预警线 ✅

> ⚠️ **重要**：所有常量都是**固定值**，不随数据熵变化 —— 预算驱动的好处正在于此：
> 实现不需要赌用户数据长什么样，只在运行时按**实际压缩后的体积**决定保留几份。

### 2.8 存储占用估算函数

```ts
// src/utils/storage.ts —— 唯一正确的占用口径
export function estimateStorageChars(): number {
  let total = 0;
  for (let i = 0; i < window.localStorage.length; i += 1) {
    const key = window.localStorage.key(i);
    if (key === null) continue;
    total += key.length + (window.localStorage.getItem(key)?.length ?? 0);
  }
  return total;   // 字节 = total * 2
}
```

**禁止**用 `new Blob([json]).size`（UTF-8 口径，中文 3 字节 → 高估占用，面板显示偏悲观）。

---

## 3. 数据结构与接口

### 3.1 类型定义草案

> 以下为**类型草案**，供实现参考，非最终代码。

```ts
// ============ src/types.ts 新增 ============

/** 主题值。 */
export type ThemeValue = 'light' | 'dark';

/** 单词进度（备份用）。 */
export interface WordsProgress {
  /** 已掌握单词字符串数组；存字符串而非下标，词库增删时记录仍有效。 */
  mastered: string[];
}

/**
 * 全量备份文件格式（v1）。
 *
 * 向后兼容：只含 {version, categories, bookmarks} 的旧文件由 parseBackupJson
 * 探测后包装成 { format: 'navhub-legacy', store } 处理。
 */
export interface NavHubBackup {
  format: 'navhub-backup';
  /** 备份文件格式版本（与 STORE_VERSION 独立演进）。 */
  formatVersion: 1;
  /** 导出时刻（epoch ms）。 */
  exportedAt: number;
  /** 导出时的应用版本与 store 结构版本，便于将来兼容判断。 */
  app: {
    storeVersion: number;
  };
  /** 收藏与分类（必填）。 */
  store: BookmarkStore;
  /** 主题；旧文件或导出时缺失则为 undefined，导入时保持当前值不变。 */
  theme?: ThemeValue;
  /** 单词进度；缺失则保持当前值不变。 */
  words?: WordsProgress;
  /** 预留扩展位：P1-5 首页模块自定义等。导入时未知字段忽略。 */
  prefs?: Record<string, unknown>;
  /** 内容摘要，导入时校验防截断（可选，仅迁移码使用）。 */
  checksum?: string;
}

/** 迁移码：gzip + base64 + 校验的文本形式。 */
export interface MigrateCode {
  /** 固定前缀，便于识别与拦截误粘贴。 */
  prefix: 'NAVHUB1:';
  /** 压缩后的 base64 负载。 */
  payload: string;
  /** 负载长度（字符数），导入时校验防截断。 */
  length: number;
  /** 简单校验和（FNV-1a 32bit，十六进制）。 */
  checksum: string;
}
```

### 3.2 备份文件格式与向后兼容（硬要求）

**新格式示例**（导出）：

```json
{
  "format": "navhub-backup",
  "formatVersion": 1,
  "exportedAt": 1733012345678,
  "app": { "storeVersion": 3 },
  "store": { "version": 3, "categories": [...], "bookmarks": [...] },
  "theme": "dark",
  "words": { "mastered": ["serendipity", "ephemeral"] }
}
```

**旧格式**（现有用户手里已有）：`{ "version": 3, "categories": [...], "bookmarks": [...] }`

**探测规则（`parseBackupJson`）**：

```
JSON.parse 成功
  ├─ 顶层有 format === 'navhub-backup'  → 新格式，取 store/theme/words
  ├─ 顶层有 categories[] && bookmarks[]  → 旧格式，包装为 { store, theme: undefined, words: undefined }
  └─ 否则                                 → 抛 ParseError('这不是本应用导出的备份文件')
```

**导入语义（PRD P0-4 AC3）**：`theme` / `words` **缺失时保持当前值不变**（不是重置为默认）。
这对旧文件至关重要 —— 旧文件导入后，用户的单词进度不能被清空。

**兼容性矩阵**：

| 文件 | 能否导入 | theme/words 处理 |
| --- | --- | --- |
| 旧格式（仅 store） | ✅ | 保持当前值不变 |
| 新格式，全字段 | ✅ | 还原全部 |
| 新格式，缺 words | ✅ | words 保持当前值 |
| 新格式，`formatVersion: 2`（未来） | ✅ 尽力而为 | 未知字段忽略；`storeVersion` 高于当前时按现有迁移逻辑处理 |
| 非本应用 JSON | ❌ | 明确报错 |

### 3.3 快照数据结构

**存储布局（每份快照独立一个 key，避免每次重写大 blob）**：

```
localStorage
├─ navhub.store.v1              主数据（不变）
├─ navhub.theme                 主题（不变）
├─ navhub.words.mastered        单词（不变）
├─ navhub.store.v1.corrupt      损坏备份（不变）
├─ navhub.snapshots.v1          快照索引（新增，小 JSON）
├─ navhub.snapshot.v1.<id>      快照负载 × N（新增，每份独立 key）
└─ navhub.backup.meta           最近一次导出时间戳（新增）
```

**为什么每份快照独立 key**：
- 新增快照只需写 1 个新 key + 1 次索引更新，而非重写 N 份数据（避免写入峰值翻倍导致配额瞬间超限）；
- 删除快照是 `removeItem`，不产生重写；
- 单份快照损坏不影响其余（PRD P0-1 AC8）。

**索引结构**（`navhub.snapshots.v1`，始终为**未压缩小 JSON**）：

```ts
/** 快照触发原因。淘汰优先级：daily(最先) < pre-rollback < pre-import(最后)。 */
export type SnapshotReason = 'pre-import' | 'pre-rollback' | 'daily' | 'pre-bulk-delete' | 'manual';

/** 快照索引项（不含负载，负载在独立 key 里）。 */
export interface SnapshotMeta {
  /** 快照 id，同时是负载 key 的后缀：navhub.snapshot.v1.<id> */
  id: string;
  /** 创建时刻（epoch ms）。 */
  createdAt: number;
  /** 触发原因。 */
  reason: SnapshotReason;
  /** 负载字符数（已压缩 base64），用于预算计算。 */
  chars: number;
  /** 快照内收藏数 / 分类数 / 单词数，列表展示用。 */
  counts: {
    bookmarks: number;
    categories: number;
    words: number;
  };
  /** 快照捕获时的 store 结构版本，回滚时据此判断是否需迁移。 */
  storeVersion: number;
}

/** 快照索引（存 navhub.snapshots.v1）。 */
export interface SnapshotIndex {
  /** 索引结构版本。 */
  version: 1;
  /** 按 createdAt 降序（最新在前）。 */
  items: SnapshotMeta[];
  /** 上次「每日自动」快照时间，用于 24h 判断。 */
  lastDailyAt: number;
}

/** 快照负载（存 navhub.snapshot.v1.<id>，值为 gzip+base64 字符串）。 */
export interface SnapshotPayload {
  store: BookmarkStore;
  theme: ThemeValue;
  words: WordsProgress;
  /** 捕获时刻，与 meta.createdAt 一致，用于交叉校验。 */
  capturedAt: number;
}
```

**版本兼容（未来升 v4 时旧快照怎么办）—— 明确策略**：

| 情况 | 处理 |
| --- | --- |
| 快照 `storeVersion` < 当前 | **回滚时**用 `parseStoreJson` 走既有迁移链（v1→v2→v3）自动补齐，**不做预先迁移**。旧快照原样保留，避免升级时批量重写撑爆配额 |
| 快照 `storeVersion` > 当前（用户降级） | 标记为「不可用（由更新版本创建）」，列表中灰显并跳过，不阻塞其余快照 |
| 快照负载 JSON 损坏 / 解压失败 | 标记为不可用，列表中显示「此快照已损坏」+ 提供删除按钮，**不影响其余快照**（PRD AC8） |
| 索引损坏 | 索引视为空；随后跑一次**孤儿清理**：扫描 `navhub.snapshot.v1.*` 前缀的 key，与索引对账，删除不在索引中的孤儿（防止索引丢失后空间泄漏） |

> **关键设计**：快照**永不预先迁移**。迁移成本推迟到回滚那一刻，且复用 `parseStoreJson` 的既有迁移链，不写第二套迁移逻辑。

### 3.4 差异（diff）与合并结果数据结构

```ts
/** 一条差异项：展示用精简信息，避免大数组占内存。 */
export interface DiffEntry {
  /** 规范化后的 URL（判重键）。 */
  url: string;
  name: string;
  /** 所属分类名（导入侧 / 当前侧），便于用户识别。 */
  categoryName: string;
}

/** 导入预览的差异结果。 */
export interface ImportDiff {
  /** 文件侧统计。 */
  incoming: { bookmarks: number; categories: number; words: number; hasTheme: boolean };
  /** 当前侧统计。 */
  current: { bookmarks: number; categories: number; words: number };
  /** 新增：文件有、当前无（按规范化 URL 判重）。 */
  added: DiffEntry[];
  /** 重复：两边都有。合并模式保留当前；覆盖模式被文件替换。 */
  duplicated: DiffEntry[];
  /** 仅当前有：覆盖模式下会消失。 */
  onlyCurrent: DiffEntry[];
  /** 分类映射结果。 */
  categories: {
    /** 需新建的分类（当前无同名同父）。 */
    toCreate: Array<{ name: string; parentName: string | null }>;
    /** 复用的现有分类数。 */
    reused: number;
  };
  /** 单词差异（仅新增，无删除语义）。 */
  words: { added: string[]; duplicated: number };
  /** 合并后预计收藏总数（供用户验算，PRD P0-2 AC4）。 */
  projectedTotal: number;
}

/** 合并执行结果。 */
export interface MergeResult {
  /** 合并后的完整 store（可直接交给 commit）。 */
  store: BookmarkStore;
  /** 合并后的单词列表（若文件含 words）。 */
  words: string[] | null;
  /** 结果摘要，用于 toast 与弹窗。 */
  summary: {
    addedBookmarks: number;
    skippedBookmarks: number;
    newCategories: number;
    reusedCategories: number;
    addedWords: number;
    /** 合并后总数，UI 必须与实际一致（PRD AC4）。 */
    totalAfter: number;
  };
}
```

**判重键（Q5 裁决）**：`normalizeUrl(url)` 的**完整结果**。
- 不用 `id`（跨设备必然不同）；
- 不按域名（`github.com/a` 与 `github.com/b` 是两条，**这是正确行为**）；
- ⚠️ **实现注意**：`Bookmark.url` 已是规范化结果（`parseStoreJson` / `addBookmark` 都调过 `normalizeUrl`），但**合并时必须再规范化一次**，防止旧数据/外部数据未规范化。

**分类匹配（Q6 裁决）**：按「**名称 + 父分类名称**」路径匹配（大小写不敏感，复用 `useBookmarks` 的 `isSameName` 语义）。
- 同名同父 → **复用当前分类**，不新建；
- 名称不存在 → 新建，并在摘要中提示「新建了 N 个分类」；
- ⚠️ **已知可接受行为**：用户本地把「AI 工具」改名为「AI」后，导入的「AI 工具」会被当作新分类 —— 摘要提示让用户能察觉。

**合并铁律（PRD P0-2 AC3/AC5）**：
- 合并模式下**当前数据任何一条都不允许被删除**（只增不减）；
- 已存在 URL 的收藏**完全不动**（`visits` / `favorite` / `tags` / `description` 全部保留当前值）；
- 合并结果必须经 `commit` **落盘成功才算成功**，失败时内存状态不得改变。

### 3.5 损坏数据下载（P0-6）

```ts
/** 损坏数据抢救。原始字符串，不做任何加工（PRD P0-6 AC5）。 */
export interface CorruptDataInfo {
  /** 原始字符串（localStorage 原值）。 */
  raw: string;
  /** 字符数。 */
  chars: number;
  /** 备份写入时间（若可推断，否则 null）。 */
  backedUpAt: number | null;
}

/** 读取损坏备份；不存在返回 null。 */
export function readCorruptData(): CorruptDataInfo | null;

/** 下载原始数据为文件（文件名含时间戳）。不做解析、不做美化、不做编码转换。 */
export function downloadCorruptData(): boolean;
```

**入口（Q10 裁决）**：① 启动提示内按钮（`BootNotice` 增加 `action` 字段）；② 设置页常驻入口（**仅在 corrupt 键存在时渲染**）。

### 3.6 类图

```mermaid
classDiagram
    direction TB

    class Bookmark {
        +string id
        +string name
        +string url
        +string description
        +string categoryId
        +boolean favorite
        +number order
        +number visits
        +number lastVisitedAt
        +number createdAt
        +string[] tags
    }
    class Category {
        +string id
        +string name
        +number order
        +string|null parentId
    }
    class BookmarkStore {
        +number version
        +Category[] categories
        +Bookmark[] bookmarks
    }
    BookmarkStore "1" *-- "many" Bookmark : contains
    BookmarkStore "1" *-- "many" Category : contains
    Bookmark "many" --> "1" Category : categoryId

    class NavHubBackup {
        +string format
        +number formatVersion
        +number exportedAt
        +AppInfo app
        +BookmarkStore store
        +ThemeValue|undefined theme
        +WordsProgress|undefined words
        +Record|undefined prefs
        +string|undefined checksum
    }
    class WordsProgress {
        +string[] mastered
    }
    class AppInfo {
        +number storeVersion
    }
    NavHubBackup "1" *-- "1" BookmarkStore : store
    NavHubBackup "1" o-- "0..1" WordsProgress : words
    NavHubBackup "1" *-- "1" AppInfo : app

    class SnapshotMeta {
        +string id
        +number createdAt
        +SnapshotReason reason
        +number chars
        +SnapshotCounts counts
        +number storeVersion
    }
    class SnapshotCounts {
        +number bookmarks
        +number categories
        +number words
    }
    class SnapshotIndex {
        +number version
        +SnapshotMeta[] items
        +number lastDailyAt
    }
    class SnapshotPayload {
        +BookmarkStore store
        +ThemeValue theme
        +WordsProgress words
        +number capturedAt
    }
    SnapshotIndex "1" *-- "many" SnapshotMeta : items
    SnapshotMeta "1" *-- "1" SnapshotCounts : counts
    SnapshotMeta "1" ..> "1" SnapshotPayload : 负载存于独立 key

    class ImportDiff {
        +DiffSide incoming
        +DiffSide current
        +DiffEntry[] added
        +DiffEntry[] duplicated
        +DiffEntry[] onlyCurrent
        +CategoryDiff categories
        +WordDiff words
        +number projectedTotal
    }
    class DiffEntry {
        +string url
        +string name
        +string categoryName
    }
    class MergeResult {
        +BookmarkStore store
        +string[]|null words
        +MergeSummary summary
    }
    class MergeSummary {
        +number addedBookmarks
        +number skippedBookmarks
        +number newCategories
        +number reusedCategories
        +number addedWords
        +number totalAfter
    }
    ImportDiff "1" *-- "many" DiffEntry : added/duplicated/onlyCurrent
    MergeResult "1" *-- "1" BookmarkStore : store
    MergeResult "1" *-- "1" MergeSummary : summary

    class StorageUtil {
        +estimateStorageChars() number
        +estimateStorageBytes() number
        +readJson~T~(key) T|null
        +writeJson(key, value) boolean
        +readRaw(key) string|null
        +removeKey(key) void
        +isStorageAvailable() boolean
    }
    class CompressUtil {
        +gzipToBase64(text) Promise~string~
        +base64ToGunzip(b64) Promise~string~
        +fnv1aHex(text) string
    }
    class BackupUtil {
        +buildBackup(store, theme, words) NavHubBackup
        +parseBackupJson(text) ParsedBackup
        +serializeBackup(backup) string
        +downloadBackup(backup) boolean
    }
    class ParsedBackup {
        +BookmarkStore store
        +ThemeValue|undefined theme
        +string[]|undefined words
        +boolean isLegacy
    }
    class SnapshotStore {
        +readIndex() SnapshotIndex
        +writeIndex(index) boolean
        +createSnapshot(reason, state) Promise~boolean~
        +listSnapshots() SnapshotMeta[]
        +loadSnapshot(id) Promise~SnapshotPayload|null~
        +rollbackTo(id, commit) Promise~boolean~
        +deleteSnapshot(id) boolean
        +evictIfNeeded(budgetChars) number
        +cleanupOrphans() number
        +shouldCreateDaily() boolean
    }
    class DiffUtil {
        +computeDiff(incoming, current) ImportDiff
        +mergeStores(incoming, current) MergeResult
        +normalizeUrlKey(url) string
        +matchCategory(name, parentName, current) string|null
    }
    class MigrateCodeUtil {
        +encodeMigrateCode(backup) Promise~string~
        +decodeMigrateCode(text) Promise~ParsedBackup~
        +isLikelyMigrateCode(text) boolean
    }

    BackupUtil ..> StorageUtil : 写文件不写 LS
    BackupUtil ..> CompressUtil : 仅迁移码用
    SnapshotStore ..> StorageUtil : 读写 LS
    SnapshotStore ..> CompressUtil : gzip+base64
    SnapshotStore ..> BackupUtil : 复用 buildBackup
    MigrateCodeUtil ..> CompressUtil : gzip+base64+校验
    MigrateCodeUtil ..> BackupUtil : 复用 buildBackup/parse
    DiffUtil ..> BookmarkStore : 纯函数

    class useBookmarks {
        +BookmarkStore store
        +Category[] categories
        +Bookmark[] bookmarks
        +BootNotice|null persistError
        +addBookmark(input) boolean
        +updateBookmark(id, input) boolean
        +deleteBookmark(id) boolean
        +toggleFavorite(id) boolean
        +moveBookmark(id, delta) boolean
        +recordVisit(id) boolean
        +addCategory(name, parentId) boolean
        +renameCategory(id, name) boolean
        +deleteCategory(id) boolean
        +replaceStore(next) boolean
        +resetToSeed() boolean
        +commit(next) boolean
        +commitQuietly(next) boolean
    }
    class useMasteredWords {
        +string[] mastered
        +number masteredCount
        +isMastered(word) boolean
        +toggleMastered(word) boolean
        +replaceMastered(next) boolean
    }
    class useTheme {
        +ThemeValue theme
        +toggleTheme() void
        +setTheme(next) boolean
    }
    class useSnapshots {
        +SnapshotMeta[] snapshots
        +number totalChars
        +boolean isCreating
        +refresh() void
        +createSnapshot(reason) Promise~boolean~
        +rollbackTo(id) Promise~boolean~
        +deleteSnapshot(id) boolean
    }

    useBookmarks ..> SnapshotStore : 破坏性操作前存快照
    useSnapshots ..> SnapshotStore : 委托
    useBookmarks ..> DiffUtil : 合并导入
    useBookmarks ..> BackupUtil : 导出
```

### 3.7 程序调用流程（时序图）

#### ① 导出全量备份

```mermaid
sequenceDiagram
    participant U as 用户
    participant IE as ImportExport
    participant UB as useBookmarks
    participant UM as useMasteredWords
    participant TH as useTheme
    participant BK as BackupUtil
    participant ST as StorageUtil

    U->>IE: 点击「导出 JSON 备份」
    IE->>IE: 展示「本次备份包含：收藏 N 条、分类 M 个、单词进度 K 个」
    U->>IE: 确认
    IE->>UB: 读取 store（内存态）
    UB-->>IE: BookmarkStore
    IE->>UM: 读取 mastered（内存态）
    UM-->>IE: string[]
    IE->>TH: 读取 theme（内存态）
    TH-->>IE: ThemeValue
    Note over IE,TH: 三个 store 均为 commit 语义<br/>内存态 == 磁盘态，可直接读内存
    IE->>BK: buildBackup(store, theme, words)
    BK-->>IE: NavHubBackup
    IE->>BK: serializeBackup(backup)
    BK-->>IE: JSON 文本（2 空格缩进）
    IE->>BK: downloadBackup(backup)
    BK-->>IE: 触发下载 navhub-backup-YYYY-MM-DD.json
    IE->>ST: writeJson(BACKUP_META_KEY, { lastBackupAt: now })
    ST-->>IE: boolean
    IE-->>U: toast「已导出备份（含单词进度）」

    Note over IE: 关键：导出读内存而非读盘<br/>因 commit 保证二者一致
```

#### ② 导入（预览 → 选择模式 → 合并/覆盖 → 落盘）

```mermaid
sequenceDiagram
    participant U as 用户
    participant IE as ImportExport
    participant BK as BackupUtil
    participant DF as DiffUtil
    participant PV as ImportPreviewDialog
    participant SS as SnapshotStore
    participant UB as useBookmarks
    participant UM as useMasteredWords
    participant ST as StorageUtil

    U->>IE: 选择 JSON 文件 / 粘贴迁移码
    IE->>BK: parseBackupJson(text)
    BK->>BK: 探测格式（新 navhub-backup / 旧 store-only）
    BK-->>IE: ParsedBackup{store, theme?, words?, isLegacy}
    IE->>ST: estimateStorageChars()
    ST-->>IE: 当前占用
    IE->>IE: 容量预检：估算写入后是否 ≤ 配额×0.9<br/>超限 → 报错并给出可执行建议，终止
    IE->>DF: computeDiff(incoming, current)
    DF->>DF: 判重键 = normalizeUrl(url) 完整结果<br/>分类按「名称+父名」匹配
    DF-->>IE: ImportDiff
    IE->>PV: 展示预览（文件名/修改时间/差异三类）
    Note over PV: 预览阶段不写入任何数据<br/>取消则完全无副作用

    U->>PV: 选择模式（默认「合并」）
    alt 合并模式（默认）
        PV-->>IE: { mode: 'merge' }
        IE->>DF: mergeStores(incoming, current)
        DF-->>IE: MergeResult{store, words, summary}
        IE->>SS: createSnapshot('pre-import', 当前状态)
        SS-->>IE: boolean（失败不阻塞，仅 toast 警告）
        IE->>UB: replaceStore(MergeResult.store)
        UB->>UB: commit：先写盘
        alt 落盘成功
            UB-->>IE: true
            IE->>UM: replaceMastered(MergeResult.words)
            UM-->>IE: boolean
            IE-->>U: toast「新增 12 条，跳过 35 条，新建 2 个分类」
        else 落盘失败（配额超限）
            UB-->>IE: false（内存状态未变）
            IE-->>U: 错误提示 + 保持弹窗打开
        end
    else 覆盖模式
        PV-->>IE: { mode: 'replace' }
        Note over PV: 「仅当前有」红色高亮警示<br/>确认按钮文案「我已了解，确认覆盖」
        IE->>SS: createSnapshot('pre-import', 当前状态)
        SS-->>IE: boolean
        IE->>UB: replaceStore(incoming.store)
        UB-->>IE: boolean
        alt 落盘成功
            IE->>UM: replaceMastered(incoming.words ?? 保持当前)
            IE->>TH: setTheme(incoming.theme ?? 保持当前)
            IE-->>U: toast「已覆盖导入 N 条收藏」
        else 落盘失败
            IE-->>U: 错误提示 + 保持弹窗打开
        end
    end
```

#### ③ 快照创建与回滚

```mermaid
sequenceDiagram
    participant U as 用户
    participant SL as SnapshotListDialog
    participant US as useSnapshots
    participant SS as SnapshotStore
    participant CZ as CompressUtil
    participant ST as StorageUtil
    participant UB as useBookmarks
    participant UM as useMasteredWords

    Note over US: —— 创建快照（每日自动 / 导入前 / 回滚前）——
    US->>SS: shouldCreateDaily()
    SS->>ST: readJson(SNAPSHOT_INDEX_KEY)
    ST-->>SS: SnapshotIndex
    SS-->>US: now - lastDailyAt > 24h
    US->>SS: createSnapshot('daily', {store, theme, words})
    SS->>CZ: gzipToBase64(JSON.stringify(payload))
    CZ-->>SS: 压缩后 base64 字符串
    SS->>SS: 计算 chars = 前缀key长度 + 值长度
    SS->>SS: evictIfNeeded(SNAPSHOT_BUDGET_CHARS - chars)
    Note over SS: 淘汰顺序：最旧 daily → 最旧 pre-rollback → 最旧 pre-import<br/>至少保留 1 份 pre-import
    SS->>ST: writeRaw(navhub.snapshot.v1.<id>, base64)
    alt 写入成功
        SS->>ST: writeJson(SNAPSHOT_INDEX_KEY, 新索引)
        ST-->>SS: true
        SS-->>US: true
    else 配额超限
        SS->>SS: 再淘汰一轮（清空全部 daily）
        SS->>ST: 重试写入
        ST-->>SS: 仍失败则返回 false
        SS-->>US: false（调用方仅警告，不阻塞主流程）
    end

    Note over U,UM: —— 回滚 ——
    U->>SL: 点击「回滚到此版本」
    SL->>US: 请求回滚 id
    US->>SS: rollbackTo(id, commit)
    SS->>ST: readRaw(navhub.snapshot.v1.<id>)
    ST-->>SS: base64 字符串
    SS->>CZ: base64ToGunzip(base64)
    CZ-->>SS: JSON 文本
    SS->>SS: JSON.parse → SnapshotPayload<br/>失败 → 标记不可用，返回 false
    SS->>SS: parseStoreJson(payload.store) 走迁移链<br/>（storeVersion 落后时自动补齐）
    Note over SS: 先存「回滚前」快照，防止回滚错了
    SS->>SS: createSnapshot('pre-rollback', 当前状态)
    SS->>UB: commit(迁移后的 store)
    UB-->>SS: boolean
    alt 落盘成功
        SS->>UM: replaceMastered(payload.words)
        SS-->>US: true
        US-->>SL: true
        SL-->>U: toast「已回滚到 X 的版本」
    else 落盘失败
        SS-->>US: false（内存状态未变）
        SL-->>U: 错误提示
    end
```

#### ④ 剪贴板文本码迁移

```mermaid
sequenceDiagram
    participant U as 用户
    participant MG as MigrateDialog
    participant MC as MigrateCodeUtil
    participant BK as BackupUtil
    participant CZ as CompressUtil
    participant CLIP as navigator.clipboard
    participant IE as ImportExport

    Note over U,CLIP: —— 导出迁移码 ——
    U->>MG: 点击「复制迁移码」
    MG->>BK: buildBackup(store, theme, words)
    BK-->>MG: NavHubBackup
    MG->>MC: encodeMigrateCode(backup)
    MC->>MC: JSON.stringify(backup)
    MC->>CZ: gzipToBase64(text)
    CZ-->>MC: base64 负载
    MC->>CZ: fnv1aHex(base64)
    CZ-->>MC: 校验和
    MC-->>MG: "NAVHUB1:<length>:<checksum>:<payload>"
    MG->>MG: 显示体积；> MIGRATE_CODE_WARN_CHARS 则建议改用文件
    MG->>CLIP: writeText(code)
    CLIP-->>MG: 成功 / 失败（降级 execCommand）
    MG-->>U: toast「迁移码已复制（N 字符）」+ 安全提示「等同于数据明文，勿公开分享」

    Note over U,IE: —— 导入迁移码 ——
    U->>MG: 粘贴文本
    MG->>MC: isLikelyMigrateCode(text)
    MC-->>MG: 前缀匹配
    MG->>MC: decodeMigrateCode(text)
    MC->>MC: 校验 length 与 checksum
    alt 校验失败（截断/损坏）
        MC-->>MG: 抛错「迁移码不完整或已损坏，请重新复制完整内容」
        MG-->>U: 明确报错，绝不导入残缺数据
    else 校验通过
        MC->>CZ: base64ToGunzip(payload)
        CZ-->>MC: JSON 文本
        MC->>BK: parseBackupJson(text)
        BK-->>MC: ParsedBackup
        MC-->>MG: ParsedBackup
        MG->>IE: 转入导入预览流程
        Note over IE: 必须走 ② 的预览流程，不得直接写入
    end
```

#### ⑤ 损坏数据下载

```mermaid
sequenceDiagram
    participant U as 用户
    participant APP as App（启动提示）
    participant SP as SettingsPage
    participant ST as StorageUtil
    participant CD as CorruptDataUtil

    Note over APP: —— 启动时检测到损坏 ——
    APP->>ST: readRaw(CORRUPT_STORAGE_KEY)
    ST-->>APP: 原始字符串 | null
    alt 存在
        APP-->>U: 提示「检测到数据异常，已为你保留原始数据」<br/>+ 按钮「下载原始数据」
        U->>APP: 点击按钮
        APP->>CD: downloadCorruptData()
        CD->>ST: readRaw(CORRUPT_STORAGE_KEY)
        ST-->>CD: 原始字符串
        CD->>CD: 构造 Blob（type: application/octet-stream）<br/>不做解析、不做美化、不做编码转换
        CD-->>U: 下载 navhub-corrupt-<timestamp>.txt
    else 不存在
        Note over APP: 不显示任何提示
    end

    Note over SP: —— 设置页常驻入口 ——
    U->>SP: 进入设置页
    SP->>CD: hasCorruptData()
    CD->>ST: readRaw(CORRUPT_STORAGE_KEY)
    ST-->>CD: 原始字符串 | null
    alt 存在
        SP-->>U: 渲染「⚠ 检测到一份损坏的原始数据 [下载原始数据]」
    else 不存在
        SP-->>U: 不渲染该区块（不占视觉空间）
    end
```

#### ⑥ 每日自动快照（启动时）

```mermaid
sequenceDiagram
    participant APP as App
    participant US as useSnapshots
    participant SS as SnapshotStore
    participant UB as useBookmarks
    participant UM as useMasteredWords

    APP->>US: 挂载后 effect（仅一次）
    US->>SS: shouldCreateDaily()
    SS-->>US: boolean
    alt 距上次 > 24h
        US->>UB: 读 store（内存态）
        US->>UM: 读 mastered（内存态）
        US->>SS: createSnapshot('daily', state)
        SS-->>US: boolean
        alt 成功
            US->>US: 静默完成，不弹提示
        else 失败
            US-->>APP: 记入面板「快照写入失败」状态，不弹 toast
        end
    else 未到时间
        US->>US: 跳过
    end
```

---

## 4. 文件清单

### 4.1 新增文件

| 路径 | 职责 |
| --- | --- |
| `src/utils/storage.ts` | localStorage 唯一封装：`readJson`/`writeJson`/`readRaw`/`removeKey`/`estimateStorageChars`/`isStorageAvailable`。**所有写盘必须经此文件** |
| `src/utils/compress.ts` | `gzipToBase64` / `base64ToGunzip`（原生 CompressionStream + 分块 btoa/atob）、`fnv1aHex` 校验和 |
| `src/utils/backup.ts` | `buildBackup` / `parseBackupJson`（含新旧格式探测）/ `serializeBackup` / `downloadBackup` |
| `src/utils/snapshot.ts` | 快照存储引擎：`readIndex`/`writeIndex`/`createSnapshot`/`loadSnapshot`/`rollbackTo`/`deleteSnapshot`/`evictIfNeeded`/`cleanupOrphans`/`shouldCreateDaily` |
| `src/utils/diff.ts` | 纯函数：`computeDiff` / `mergeStores` / `normalizeUrlKey` / `matchCategory` |
| `src/utils/migrate-code.ts` | 迁移码编解码：`encodeMigrateCode` / `decodeMigrateCode` / `isLikelyMigrateCode` |
| `src/utils/corrupt.ts` | 损坏数据抢救：`readCorruptData` / `hasCorruptData` / `downloadCorruptData` |
| `src/store/useSnapshots.ts` | 快照 React hook：列表状态 + 创建/回滚/删除动作委托给 `snapshot.ts` |
| `src/components/DataSafetyPanel.tsx` | 设置页「数据安全」区块：占用进度条、备份新鲜度、快照统计、损坏数据入口 |
| `src/components/ImportPreviewDialog.tsx` | 导入预览 + 模式选择 + 差异明细（新增/重复/仅当前有） |
| `src/components/SnapshotListDialog.tsx` | 快照列表 + 回滚二次确认 + 删除 + 容量预算说明 |
| `src/components/MigrateDialog.tsx` | 迁移码复制/粘贴 + 体积提示 + 安全提示 |

### 4.2 需修改的现有文件（**明确改什么**）

| 路径 | 改动内容（具体到函数） |
| --- | --- |
| `src/constants.ts` | ① 新增快照/备份相关 key：`SNAPSHOT_INDEX_KEY="navhub.snapshots.v1"`、`SNAPSHOT_KEY_PREFIX="navhub.snapshot.v1."`、`BACKUP_META_KEY="navhub.backup.meta"`；② 新增预算常量（§2.7 全部）；③ `MAX_BOOKMARKS` **维持 2000**，补充注释说明「新增与导入共用」；④ 新增 `MAX_BOOKMARKS_MESSAGE` 友好文案 |
| `src/types.ts` | 新增 `ThemeValue`、`WordsProgress`、`NavHubBackup`、`AppInfo`、`SnapshotReason`、`SnapshotMeta`、`SnapshotCounts`、`SnapshotIndex`、`SnapshotPayload`、`ImportDiff`、`DiffEntry`、`MergeResult`、`MergeSummary`、`ParsedBackup`、`CorruptDataInfo`、`MigrateCode`（§3.1） |
| `src/utils/parse.ts` | ① **`parseStoreJson`：移除条数上限校验**（第 115-119 行 `options.enforceLimits && raw.bookmarks.length > MAX_BOOKMARKS` 分支删除），`enforceLimits` 语义收窄为「单条字段级校验（URL 长度 / 标签数与长度）」；② 保留 v1→v2→v3 迁移、宽容降级、脏数据压平**全部不动**；③ 导出 `ParseError` 不变 |
| `src/utils/parse.ts` | ④ `parseBookmarksHtml`：**同样移除条数上限**（第 343-345 行），避免 HTML 导入与 JSON 导入行为不一致 |
| `src/store/useBookmarks.ts` | ① **`addBookmark`（第 323-346 行）新增 `MAX_BOOKMARKS` 校验**：超限返回 `false` 并通过 `setPersistError` 给出友好提示；② `BootNotice` 接口**新增可选 `action?: 'download-corrupt'`** 字段，供启动提示渲染按钮；③ `computeInitialStore`（第 70-125 行）**损坏分支的文案改为用户语言**（不再暴露 `CORRUPT_STORAGE_KEY` 字符串），并带 `action: 'download-corrupt'`；④ **新增 `mergeStore(next: MergeResult)`** 方法（内部仍走 `commit`）；⑤ `commit` / `commitQuietly` **语义完全不变**（先落盘后更新内存） |
| `src/store/useMasteredWords.ts` | ① **移除 `useEffect` 落盘**（第 31-37 行），改为 `commit` 语义：`toggleMastered` 先 `localStorage.setItem` 成功才 `setMastered`，失败返回 `false`；② **新增 `replaceMastered(next: string[]): boolean`** 供导入/回滚使用；③ **新增 `mastered` 数组导出**（当前只导出 `masteredCount`，备份需要完整数组）；④ 写入失败时**不再静默忽略**，通过返回值让调用方提示（单词进度是长期积累资产，不能静默丢） |
| `src/store/useTheme.ts` | ① **移除 `useEffect` 落盘**，改为 `setTheme(next): boolean` 先落盘后更新；② **新增 `setTheme` 导出**（当前只有 `toggleTheme`，导入/回滚需要直接设值）；③ 保留 `document.documentElement.classList.toggle` 的 DOM 同步（可在 setState 后同步执行，因主题无数据丢失风险） |
| `src/components/ImportExport.tsx` | ① **`handleExport`（第 39-52 行）改为导出 `NavHubBackup`**（含 theme + words），不再是裸 `JSON.stringify(store)`；② 导出前展示「本次备份包含：收藏 N 条、分类 M 个、单词进度 K 个」（PRD P0-4 AC5）；③ **`handleFile`（第 55-66 行）改为调 `parseBackupJson`**，并移除 `enforceLimits: true` 的条数拒绝；④ **移除原 `ConfirmDialog` 覆盖确认**（第 204-219 行），改为打开 `ImportPreviewDialog`；⑤ 新增「迁移码」入口按钮；⑥ 恢复预置数据**前先存 `pre-import` 快照**（第 165-199 行）；⑦ 组件 props 新增 `theme` / `mastered` / `onReplaceTheme` / `onReplaceMastered` / `onCreateSnapshot` |
| `src/components/SettingsPage.tsx` | ① 在「数据概览」与「分类管理」之间**插入 `<DataSafetyPanel />`**（PRD §6.1）；② 新增 props：`snapshots` / `storageChars` / `lastBackupAt` / `hasCorruptData` / `onOpenSnapshots` / `onOpenMigrate` / `onDownloadCorrupt` / `onBackupNow`；③ 「导入 / 导出」区块文案补充「备份包含主题与单词进度」 |
| `src/App.tsx` | ① 接入 `useSnapshots`，**每日自动快照 effect（仅跑一次）**；② 把 `theme` / `mastered` / `setTheme` / `replaceMastered` 传给 `ImportExport`；③ **启动提示（`persistError` effect，第 80-85 行）支持 `action: 'download-corrupt'`**：渲染带按钮的提示；④ 破坏性操作（删除收藏、删除分类）前存快照；⑤ 新增 `SnapshotListDialog` / `MigrateDialog` 的开关状态 |
| `src/components/BookmarkForm.tsx` | 新增「已达上限」错误展示（`addBookmark` 返回 false 且原因是超限时的提示） |
| `src/components/CategoryManager.tsx` | 删除分类前触发 `pre-bulk-delete` 快照（分类结构不可恢复，见 PRD §2.6） |

### 4.3 不修改的文件（明确保护）

`src/utils/url.ts`、`src/utils/sort.ts`、`src/utils/id.ts`、`src/utils/favicon.ts`、`src/utils/daily.ts`、`src/data/*`、`src/router/useRoute.ts`、`src/components/{BookmarkCard,BookmarkGrid,CategoryTreeNav,EmptyState,ExploreHero,ExplorePage,Favicon,Highlight,HomeCalendar,HomeHero,HomeSections,Modal,ConfirmDialog,MomentCard,RankPage,TagsPage,Toast,TopNav,WordCard}.tsx`、`src/index.css`、`src/main.tsx`。

> `Modal` / `ConfirmDialog` 已具备弹窗栈、焦点陷阱、背景 inert，**新弹窗直接复用**，不重写。

---

## 5. 任务列表

> 按四批落地顺序组织。每条含验收方式（怎么证明它做对了）。

### T01 · 基础设施与容量预算落地

| 项 | 内容 |
| --- | --- |
| **涉及文件** | `src/constants.ts`、`src/types.ts`、`src/utils/storage.ts`、`src/utils/compress.ts` |
| **前置依赖** | 无 |
| **优先级** | P0 |
| **内容** | ① 按 §2.7 落地全部预算常量与新 key；② 实现 `storage.ts`（唯一写盘封装 + `estimateStorageChars`）；③ 实现 `compress.ts`（原生 CompressionStream + 分块 btoa/atob + FNV-1a）；④ `types.ts` 落地 §3.1 全部类型 |
| **验收方式** | ① **单元验证**：`estimateStorageChars()` 对 `localStorage.setItem('k','{"a":1}')` 返回 **9**（key 1 + value 7），不是 5、不是 8；② **往返验证**：`base64ToGunzip(gzipToBase64(s)) === s`，s 取 1MB 随机字符串（验证分块不丢数据、不栈溢出）；③ **压缩比验证**：对 2000 条合成 store，压缩后字符数落在 `原始 × 0.45 ~ 0.55` 区间；④ `tsc --noEmit` 通过 |
| **回滚** | 纯新增文件 + 常量追加，无行为变更，可直接删除 |

### T02 · 修复往返断裂（P0-5）+ 损坏数据抢救（P0-6）

| 项 | 内容 |
| --- | --- |
| **涉及文件** | `src/utils/parse.ts`、`src/utils/corrupt.ts`、`src/store/useBookmarks.ts`、`src/components/SettingsPage.tsx`、`src/components/DataSafetyPanel.tsx`、`src/App.tsx` |
| **前置依赖** | T01 |
| **优先级** | P0 |
| **内容** | ① `parse.ts` 移除 JSON 与 HTML 两条路径的条数上限校验（`enforceLimits` 收窄为字段级）；② `addBookmark` 新增 `MAX_BOOKMARKS` 校验 + 友好提示；③ 新增导入期**容量校验**（§2.6 方案 B）；④ 新增 `corrupt.ts` 抢救工具；⑤ `computeInitialStore` 损坏分支文案改用户语言 + `action` 字段；⑥ 新增 `DataSafetyPanel`（占用进度条、预警分级、损坏数据入口）；⑦ `App.tsx` 启动提示支持按钮 |
| **验收方式** | ① **往返不变量（核心）**：构造 2001 / 3000 / 5000 条 store → `parseStoreJson(JSON.stringify(store))` **必须成功**（回归测试）；② `addBookmark` 在 2000 条时返回 `false` 且**内存 bookmarks 数不变**；③ 2001 条时 `addBookmark` 前先手动删 1 条即可成功（证明提示可执行）；④ corrupt 键存在时：启动提示出现「下载原始数据」按钮，设置页出现常驻入口；点击下载得到**字节级等于** `localStorage.getItem(CORRUPT_STORAGE_KEY)` 的文件（用 `FileReader` 读回比对）；⑤ corrupt 键不存在时两处入口**均不渲染**；⑥ 面板占用数值与手工计算 `Σ(key.length+value.length)*2` 一致 |
| **回滚** | `parse.ts` 条数校验是**行为变更**（破坏性，见 §7）；回滚需同时回滚 `addBookmark` 校验，否则会退化为「新增不校验、导入不校验」的宽松态（比现状更安全，可接受） |

### T03 · 全量备份导出与向后兼容导入（P0-4）

| 项 | 内容 |
| --- | --- |
| **涉及文件** | `src/utils/backup.ts`、`src/store/useMasteredWords.ts`、`src/store/useTheme.ts`、`src/components/ImportExport.tsx` |
| **前置依赖** | T01, T02 |
| **优先级** | P0 |
| **内容** | ① `backup.ts`：`buildBackup` / `parseBackupJson`（新旧格式探测）/ `serializeBackup` / `downloadBackup`；② **`useMasteredWords` 改造为 commit 语义** + 导出 `mastered` 数组 + `replaceMastered`；③ `useTheme` 改造为 commit 语义 + `setTheme`；④ `ImportExport.handleExport` 改为导出全量；⑤ 导出前展示备份内容清单 |
| **验收方式** | ① **向后兼容（硬要求）**：用改造前导出的**只含 store 的旧 JSON** 导入 → 成功，且**当前 theme 与 words 保持不变**（不被重置）；② 导出文件含 `format`/`formatVersion`/`exportedAt`/`app.storeVersion`/`store`/`theme`/`words` 七个字段；③ 导出前 UI 显示的「收藏 N 条、分类 M 个、单词进度 K 个」与文件内容**逐一相等**；④ **落盘语义验证**：mock `localStorage.setItem` 抛异常 → `toggleMastered` 返回 `false` 且**内存 mastered 数组不变**（不再有「提示成功但刷新后消失」）；⑤ 导入新格式文件后 theme 与 words 均被正确还原；⑥ 导入缺 `words` 字段的新格式文件 → words 保持当前值 |
| **回滚** | `useMasteredWords` / `useTheme` 的 commit 改造是**语义变更**；回滚需整体回退两个 store 文件，否则出现「一半 commit 一半 effect」的更糟状态 |

### T04 · 导入预览 + 合并导入（P0-3 + P0-2）

| 项 | 内容 |
| --- | --- |
| **涉及文件** | `src/utils/diff.ts`、`src/components/ImportPreviewDialog.tsx`、`src/components/ImportExport.tsx`、`src/store/useBookmarks.ts` |
| **前置依赖** | T03 |
| **优先级** | P0 |
| **内容** | ① `diff.ts`：`computeDiff` / `mergeStores` / `normalizeUrlKey` / `matchCategory`；② `ImportPreviewDialog`：文件名+修改时间、两侧统计、三类差异明细（前 5 条 + 展开全部）、模式选择（默认合并）、覆盖模式红色警示；③ `useBookmarks` 新增 `mergeStore`；④ `ImportExport` 接入预览流程，移除原覆盖确认弹窗 |
| **验收方式** | ① **判重正确性**：`github.com/a` 与 `github.com/b` 必须判为**两条不同**收藏（不按域名合并）；`https://a.com` 与 `a.com`（规范化后相同）判为**重复**；② **只增不减（硬要求）**：合并后 `当前 bookmarks ∪ 导入 bookmarks` 的 URL 集合 == 合并后 URL 集合，**当前任何一条都不消失**；③ **本地数据不变**：对已存在 URL 的收藏，`visits`/`favorite`/`tags`/`description` 合并前后**逐一相等**；④ **可验算**：`summary.totalAfter === 合并后 store.bookmarks.length === 合并前 + addedBookmarks`；⑤ **预览零副作用**：打开预览 → 取消 → `localStorage` 内容与 `store` 内存态**完全未变**（快照计数亦不变）；⑥ 覆盖模式下「仅当前有」列表条数 == `current.bookmarks - duplicated`；⑦ 导入前自动生成 `pre-import` 快照（可在快照列表看到）；⑧ **落盘失败**：mock 写盘抛错 → 合并返回 false，**内存 store 不变**，弹窗保持打开；⑨ 2000 条文件预览不卡主线程（`computeDiff` 应为 O(n) Map 查找，实测 < 50ms） |
| **回滚** | 预览为纯新增；合并逻辑集中在 `diff.ts`，可单独回退到「仅覆盖」模式（保留预览 UI） |

### T05 · 自动快照与历史回滚（P0-1）+ 剪贴板迁移（P0-7）

| 项 | 内容 |
| --- | --- |
| **涉及文件** | `src/utils/snapshot.ts`、`src/store/useSnapshots.ts`、`src/components/SnapshotListDialog.tsx`、`src/utils/migrate-code.ts`、`src/components/MigrateDialog.tsx`、`src/App.tsx` |
| **前置依赖** | T02, T03, T04 |
| **优先级** | P0 |
| **内容** | ① `snapshot.ts` 完整引擎（索引 + 独立负载 key + 压缩 + 预算淘汰 + 孤儿清理 + 损坏标记）；② `useSnapshots` hook；③ `SnapshotListDialog`（列表、回滚二次确认、删除、容量说明）；④ `App.tsx` 每日自动快照 effect + 破坏性操作前存快照；⑤ `migrate-code.ts` + `MigrateDialog` |
| **验收方式** | ① **快照存在性**：执行导入覆盖 / 恢复预置后，快照列表出现 `pre-import` 条目，其 `counts.bookmarks` **等于操作前的收藏数**；② **预算淘汰**：在 2000 条库下连续创建 6 份快照 → 最终保留数 == `min(10, floor(SNAPSHOT_BUDGET_CHARS / 单份实际压缩后字符数))`。**断言用公式而非写死数字**（mid 档预期 8 份、high 档预期 3 份，取决于测试数据熵），且**全部为 `pre-import` 时保留最新的 1 份**；③ **淘汰顺序**：混合 `daily` 与 `pre-import` 各 3 份、超预算 → `daily` 全部先被淘汰，`pre-import` 全部保留；④ **回滚前存快照**：回滚到快照 A 后，列表出现 `pre-rollback` 条目，其内容 == 回滚前状态；再回滚到该 `pre-rollback` → 数据**精确恢复**为回滚前状态；⑤ **回滚落盘失败**：mock 写盘抛错 → 回滚返回 false，**内存 store 不变**；⑥ **快照写入失败不阻塞**：mock 快照写入抛错 → 导入/回滚**仍正常完成**（PRD AC7）；⑦ **损坏快照**：手动改坏某份快照的 localStorage 值 → 该条标记「已损坏」并可删除，**其余快照正常回滚**；⑧ **索引丢失**：删掉 `navhub.snapshots.v1` → 启动后孤儿清理删除所有 `navhub.snapshot.v1.*` 残留（不泄漏空间）；⑨ **版本兼容**：构造 `storeVersion: 1` 的快照 → 回滚成功且字段被自动补齐（走既有迁移链）；`storeVersion: 99` → 标记不可用，不阻塞其余；⑩ **迁移码往返**：`decodeMigrateCode(encodeMigrateCode(backup))` 深度相等；**截断** payload → 明确报错不导入；**篡改** payload → checksum 不匹配报错；⑪ 迁移码粘贴后**必须**进入预览流程（断言未直接写入）；⑫ > `MIGRATE_CODE_WARN_CHARS` 时 UI 建议改用文件 |
| **回滚** | 快照与迁移码均为**纯新增旁路**，可整体删除两个工具文件 + 两个组件 + `useSnapshots`，主数据不受影响；删除后需清理残留 key（提供一次性清理函数） |

### 后续批次（不在本次 P0 范围）

| 批次 | 内容 | 备注 |
| --- | --- | --- |
| 第四批 | P1-4 PWA → P1-1 批量操作 → P1-3 命令面板 → P1-5 首页自定义 | P1-5 的配置需写入 `NavHubBackup.prefs`（已在格式中预留）；P1-1 批量删除前存 `pre-bulk-delete` 快照（`SnapshotReason` 已预留该枚举值） |
| 单独排期 | P1-2 失效链接检测 | 受同源策略限制，需先接受局限 |
| 降级 | P0-7 二维码 | 按 Q4 裁决降级 P1 |

---

## 6. 依赖包列表

**新增第三方依赖：无。**

全部能力使用浏览器原生 API：

| 能力 | 原生 API | 浏览器支持 |
| --- | --- | --- |
| 压缩/解压 | `CompressionStream` / `DecompressionStream` | Chrome 80+ / Firefox 113+ / Safari 16.4+（Baseline Widely Available） |
| Base64 | `btoa` / `atob` | 全浏览器 |
| 剪贴板 | `navigator.clipboard.writeText` | Chrome 66+ / Firefox 63+ / Safari 13.1+（需降级 `execCommand` 兜底） |
| 文件下载 | `Blob` + `URL.createObjectURL` | 全浏览器（现有 `handleExport` 已在用） |
| 文件读取 | `File.text()` | 全浏览器（现有 `handleFile` 已在用） |

现有依赖保持不变：`react@^18.3.1`、`react-dom@^18.3.1`、`lucide-react@^0.468.0`；开发依赖 `vite@^6.0.5`、`typescript@^5.6.3`、`tailwindcss@^3.4.17` 等。

> **降级要求**：`CompressionStream` 不可用时（极旧浏览器），快照功能**降级为不压缩存储**（预算内份数减少），并在面板提示；**不得**因此阻塞导入导出主流程。

---

## 7. 共享知识（跨文件约定）

### 7.1 localStorage key 命名规范

| 规范 | 说明 |
| --- | --- |
| 前缀 | 全部以 `navhub.` 开头 |
| 格式 | `navhub.<域>.<版本>`；版本后缀**只在结构不兼容变更时递增** |
| 现有 key | `navhub.store.v1` / `navhub.store.v1.corrupt` / `navhub.theme` / `navhub.words.mastered` —— **一律不改名**（改名会丢失存量数据） |
| 新增 key | `navhub.snapshots.v1`（索引）/ `navhub.snapshot.v1.<id>`（负载）/ `navhub.backup.meta` |
| 快照负载 key | 前缀 + id，id 用 `createId('snap')`；**索引是唯一权威**，不在索引中的负载视为孤儿并清理 |
| 禁止 | 禁止在 key 里存用户数据；禁止动态生成无前缀 key |

> ⚠️ `STORE_STORAGE_KEY = "navhub.store.v1"` 的 `.v1` 与 `STORE_VERSION = 3` **不是同一个版本号**：前者是「存储槽位版本」（永不升级，保证老数据可读），后者是「数据结构版本」（随结构升级）。新 key 命名不要混淆这两者。

### 7.2 错误处理约定

| 约定 | 说明 |
| --- | --- |
| 错误类型 | 解析/校验失败统一抛 `ParseError`（`src/utils/parse.ts` 已有），UI 直接展示 `error.message`；**不新增其他错误类** |
| 错误文案 | 必须给**可执行的下一步**。❌「请拆分后导入」→ ✅「导入数据约 2.9 MB，超出浏览器存储上限。请先删除部分收藏或清理旧快照后重试。」 |
| 写盘失败 | **不抛异常**，返回 `boolean`；由 `commit` 统一设置 `persistError` 并弹提示 |
| 快照失败 | **不阻塞主流程**（PRD AC7）；仅在面板状态中体现，不弹 toast 打断用户 |
| 迁移码校验失败 | 明确区分「截断」（length 不符）与「损坏」（checksum 不符），**绝不导入残缺数据** |
| 预览阶段 | **绝对不写任何数据**；用户取消则完全无副作用（含不创建快照） |

### 7.3 🔴 落盘语义约定（统一 `useMasteredWords` 的不一致）

**现状不一致（主理人已确认）**：

| Store | 现状 | 风险 |
| --- | --- | --- |
| `useBookmarks` | `commit`：**先落盘成功 → 再更新内存**，失败返回 false 并提示 | 无（设计正确） |
| `useMasteredWords` | `useEffect`：**先更新内存 → 后落盘**，失败**静默忽略** | ①「提示成功但刷新后消失」；② 快照可能拍到「内存新、磁盘旧」的单词进度 |
| `useTheme` | 同上（`useEffect`） | 主题丢失影响小，但备份一致性同样受损 |

**决策：统一到 `commit` 语义，不接受 best-effort。**

理由：
1. 单词进度是**长期积累资产**（PRD §2.1 明确「丢失后果：长期积累的学习进度清零」），与访问计数（`commitQuietly`，丢了无所谓）性质完全不同，不能用 best-effort；
2. 备份/快照要求「内存态 == 磁盘态」才可信。若接受 best-effort，则每次备份都需额外从磁盘重读并比对，复杂度更高且仍有窗口期；
3. 改造量小（两个小 hook），收益明确。

**统一后的约定（所有 store 必须遵守）**：

```
写操作 = 先 localStorage.setItem 成功 → 再 setState
  ├─ 成功：返回 true，内存与磁盘一致
  └─ 失败：返回 false，内存状态【保持不变】，由调用方提示
```

**唯一例外**：`commitQuietly`（访问计数 `recordVisit`）—— 数据可丢弃，落盘失败不改内存也不提示。这是**显式声明的例外**，不是遗漏。

**备份读取约定**：因 commit 保证内存 == 磁盘，**导出与快照一律读内存态**，不读盘。

**`toggleMastered` 行为变更说明**：改造后，若落盘失败，用户的「已掌握」标记**不会**生效（界面也不变），并会收到提示。这是**从「假成功」变为「诚实的失败」**，是修复而非退化。

### 7.4 新增常量放哪

| 类别 | 位置 |
| --- | --- |
| 全部 `localStorage` key | `src/constants.ts`（唯一来源，禁止硬编码字符串） |
| 容量预算 / 阈值 / 份数上限 | `src/constants.ts`，注释必须写**推导依据**（如「= 配额 40%，见 architecture §2.4」） |
| 规划用单条体积（300 字符等） | `src/constants.ts`（`PLANNING_CHARS_PER_BOOKMARK` 等），供容量预估函数使用 |
| 用户可见文案 | `src/constants.ts`（如 `PERSIST_ERROR_MESSAGE` 既有做法），不放组件内 |
| 业务阈值（如 24h 每日快照间隔） | `src/constants.ts` |

### 7.5 其他约定

- **时间**：全部用 epoch ms（`number`），与现有 `createdAt` / `lastVisitedAt` 一致；仅导出文件的 `exportedAt` 也用 epoch ms（避免时区歧义）。
- **id**：继续用 `createId(prefix)`，新增 `'snap'` 前缀；**判重一律不用 id**。
- **URL 判重**：唯一判重键 = `normalizeUrl(url)` 的完整结果。
- **分类名比较**：大小写不敏感 + trim（复用 `useBookmarks` 的 `isSameName` 语义）。
- **不引入新状态管理库**：继续用 hooks + props。
- **弹窗**：复用 `Modal` / `ConfirmDialog`（已有弹窗栈 + 焦点陷阱 + 背景 inert），不重写。
- **UI 风格**：沿用印章风 `stamp-card` / `stamp-btn-*`，强调色 butter / coral。

---

## 8. 风险与回滚

### 8.1 破坏性改动（必须谨慎）

| # | 改动 | 破坏性 | 风险 | 回滚方式 |
| --- | --- | --- | --- | --- |
| D1 | `parse.ts` 移除条数上限校验 | **是**（导入行为变更） | 放宽后超大文件可能写入失败（但由容量校验兜住） | `git revert` 该文件；需**同时**回滚 `addBookmark` 校验，否则退化为「两处都不校验」的宽松态（比现状更安全，可接受） |
| D2 | `useMasteredWords` 改 commit 语义 | **是**（落盘语义变更） | 落盘失败时「已掌握」不再假成功 → 用户可能觉得"点了没反应" | 整体回退该文件；**不可只回退一半**（会出现语义混杂） |
| D3 | `useTheme` 改 commit 语义 | **是** | 同 D2 | 同 D2 |
| D4 | 导出格式从裸 store 改为 `NavHubBackup` | **是**（文件结构变更） | 若 `parseBackupJson` 探测逻辑有误，旧文件导不回来 | **必须先做 T03 验收①（向后兼容回归）再合并**；回滚 = 还原 `handleExport` + 移除 `backup.ts` |
| D5 | `ImportExport` 移除原覆盖确认弹窗 | **是**（交互变更） | 若预览弹窗有 bug，用户失去确认环节 | 保留 `ConfirmDialog` 代码路径作为 feature flag，回滚时切回 |

### 8.2 非破坏性改动（可安全回滚）

| 改动 | 回滚方式 |
| --- | --- |
| `storage.ts` / `compress.ts` 新增 | 直接删除（纯新增） |
| `snapshot.ts` / `useSnapshots` / 快照弹窗 | 删除文件 + 清理残留 key（`navhub.snapshots.v1`、`navhub.snapshot.v1.*`） |
| `diff.ts` / 预览弹窗 | 删除文件，`ImportExport` 还原为直接覆盖 |
| `migrate-code.ts` / 迁移弹窗 | 直接删除 |
| `corrupt.ts` / 面板 | 直接删除（损坏数据仍在 localStorage 里，不会丢） |
| `constants.ts` 新增常量 | 直接删除对应行 |

### 8.3 主要风险清单

| # | 风险 | 概率 | 影响 | 缓解 |
| --- | --- | --- | --- | --- |
| R1 | **高熵大库（接近 2000 条且描述很长）份数会降档**（典型用户仍可拿到 8 份，最坏情况降至 3 份） | 中 | 中（用户可能找不到想要的快照） | UI 诚实说明预算与实际份数；「导入前」快照永不淘汰；面板显示「快照最多占用约 2 MB」并展示当前实际可保留份数 |
| R2 | **压缩在极旧浏览器不可用** | 低 | 中 | 降级为不压缩（份数减少），不阻塞主流程；面板提示 |
| R3 | **base64 大数组栈溢出** | 中 | 高（快照写入失败） | `compress.ts` 必须**分块**（每块 ≤8192 字节）调用 `String.fromCharCode`；T01 验收② 用 1MB 数据验证 |
| R4 | **索引与负载不一致**（写负载成功、写索引失败） | 中 | 中（孤儿快照占空间） | 索引写入失败时**回滚删除刚写的负载**；启动时跑 `cleanupOrphans` 对账 |
| R5 | **快照异步写入与页面卸载竞争**（用户导出后立即关页） | 低 | 低 | 「导入前」快照必须在导入动作**之前** `await` 完成；「每日自动」丢失可接受 |
| R6 | **容量估算与浏览器实际计费有偏差** | 中 | 中 | 用 `length×2` 官方口径；预留充足余量（2000 条库 high 档总占用 54.6%）；写入仍以 `try/catch` 为最终防线 |
| R7 | **合并导入后分类爆炸**（用户本地改过分类名） | 中 | 中 | 摘要明确提示「新建了 N 个分类」；Q6 已裁决接受此行为 |
| R8 | **回滚操作本身失败导致数据卡在中间态** | 低 | 高 | 回滚前必存 `pre-rollback` 快照；回滚走 `commit`，失败则内存不变（原子性由 commit 保证） |
| R9 | **存量超限用户（>2000 条）导入被容量校验拒绝** | 低 | 中 | 容量校验前**先清空全部快照**腾空间（实测 5000 条库可行）；文案给出可执行建议 |
| R10 | **大文件预览卡主线程**（PRD P0-3 AC7） | 中 | 中 | `computeDiff` 用 Map 做 O(n) 查找；差异明细只存精简 `DiffEntry`；列表默认只渲染前 5 条 |
| R11 | **用户数据熵超出 high 档假设**（如未来 P2-4 加备注/摘录，单条涨到 2000+ 字符） | 低 | 高（快照份数骤降） | 预算驱动天然自愈（自动降档不报错）；但若新增字段会显著增大单条体积，**必须重新走本预算**并复核 `MAX_BOOKMARKS` |

### 8.4 部署与灰度建议

1. **T01 → T02 → T03 → T04 → T05 严格串行**，每批合并前跑完该批验收项；
2. **T02 与 T03 之间建议发布一次**（修复往返断裂 + 抢救入口，用户可立即受益，且风险低）；
3. **T05（快照）最后做**，确保容量预算与所有写盘路径已稳定；
4. 全部完成后跑一次**端到端回归**：导出 → 清空 localStorage → 导入 → 数据完全一致（含 theme 与 words）。

---

## 9. 待明确事项（需主理人/用户裁决）

> 产品经理已裁决的 Q1~Q10 不再列出。以下是本方案推导过程中**新产生**的问题，
> **主理人已全部裁决（✅），本节转为「已决事项」记录**，供实现时对照。

| # | 问题 | 裁决 | 理由与落地要求 |
| --- | --- | --- | --- |
| **A1** | 快照保留策略 | ✅ **采纳预算驱动** | 份数上限仍为 **10**（典型用户能拿到满额），高熵大库自动降档。<br>**采纳理由不是"做不到 10 份所以妥协"**，而是：① 预算驱动对低/中/高三档熵**均成立**，不需要赌用户数据长什么样；② 天然自愈 —— 数据变多或变"贵"时自动减少份数，**不会某天突然保存失败**；③ 避免为一个虚构的典型值写死常量。<br>实测：典型（mid）2000 条库可存 **8 份**；最坏（high）降至 **3 份**，但「导入前」永不淘汰 |
| **A2** | MAX_BOOKMARKS 维持 2000 | ✅ **采纳** | 零和论证成立：3000 条会把典型用户快照从 8 份砍到 5 份。P0-5 痛点是「导不回来」不是「存不下」。若未来放宽，上限 3000 |
| **A3** | 导入改容量校验（偏离 Q3 字面） | ✅ **采纳** | 存量超限用户导出后仍导不回来就等于没修。**「任何能导出的状态，导出后必须能原样导入成功」作为硬性不变量写进文档**（见 §2.6） |
| **A4** | 快照必须压缩 | ✅ **采纳** | high 档下不压缩 2000 条只能存 1 份。原生 `CompressionStream`，零依赖 |
| **A5** | commit 语义行为变更 | ✅ **采纳** | 落盘失败时「已掌握」不再假成功 —— 这是**修复不是退化** |
| **A6** | UI 诚实提示预算与实际份数 | ✅ **采纳** | 快照列表底部常驻容量说明 + 显示当前实际可保留份数 |
| **A7** | 迁移码阈值 400,000 字符 | ✅ **采纳** | 超过则建议改用文件，但仍允许复制 |
| **A8** | 存量超限用户引导 | ✅ **采纳本次不做** | 容量校验已保证他们能正常导出导入，不会被锁死 |

**另：主理人已认可「零新增依赖」（原生 CompressionStream），不引入二维码库。**

### 9.1 容量测算方法论修正记录（重要）

> 本节记录一次**方法论纠错**，避免后续实现者重复踩坑。

**问题**：本方案初版测算样本为**全随机字符串**（name/url/description/id 全部随机字符），
得出「2000 条库只能存 3 份，10 份物理上不可能」。主理人独立复测后指出这是**最坏情况而非典型情况**。

**修正**：
1. 补齐 low / mid / high **三档熵**对照（§2.2.1 / §2.4）；
2. 结论措辞由「10 份物理上不可能」改为「**10 份在最坏情况（高熵数据）下不可达，典型数据下可达；预算驱动方案对两种情况均成立**」；
3. high 档保留为**容量下限保证**，mid 档作为**用户实际看到的典型份数**；
4. 压缩后体积三档差 **3.6 倍**（原始体积仅差 24%），说明**熵对压缩比的影响远大于对原始体积的影响**。

**给实现者的启示**：做容量测算时，**合成数据的熵必须显式声明**。
全随机数据适合做**最坏情况边界**，不适合当典型值；真实感数据应复用真实站点名、公共 URL 前缀、
高重复 categoryId 与空标签。

---

## 附录 A · 容量预算速查表

```
配额                5 MiB = 5,242,880 字节 = 2,621,440 字符（UTF-16，key+value）
单条收藏            300 字符规划（实测 215~489，加权 324）
单个分类            74 字符
单词进度（49 词）   640 字符
主题                20 字符
gzip+base64 落盘系数  low 0.174 / mid 0.258 / high 0.506（相对原始 JSON 字符数）

MAX_BOOKMARKS       2000        主数据 613,078 字符 = 1.17 MiB = 23.4%
快照预算            1,048,576 字符 = 2.00 MiB = 40%
份数上限            10（典型用户可拿满额）
单份压缩快照@2000   low 147 KB / mid 239 KB / high 530 KB
可保留份数@2000     low 13 / mid 8（典型）/ high 3（最坏）
总占用@2000满库     mid 61% / high 54.6%
预警线 80%          2,097,152 字符 = 4.00 MiB
高危线 95%          2,490,368 字符 = 4.75 MiB
理论最大可导入      ≈ 7,860 条（快照全清，留 10% 余量）
```

## 附录 B · 实测数据来源与三档构造方式

### B.1 通用测量方法

| 项 | 方法 |
| --- | --- |
| 运行环境 | Node 22 + esbuild 打包真实 `src/data/seed.ts` / `src/utils/id.ts` |
| 序列化 | `JSON.stringify()` 真实 `Bookmark` / `Category` 对象（与落盘形态一致） |
| 压缩 | Node `zlib.gzipSync(level 9)`；base64 系数 1.333 为数学确定值 |
| 配额口径 | `key.length + value.length` × 2 字节（UTF-16），MDN Storage quotas |
| 随机性 | 固定种子线性同余发生器，**结果可复现** |
| 样本量 | 单条体积分布：每档 2000 条；压缩比：按 500/1000/2000/3000 四档规模 |

### B.2 三档熵的构造方式（可复现）

| 档位 | 构造方式 | 模拟的真实场景 |
| --- | --- | --- |
| **low** | 真实站点名池（GitHub/知乎/掘金…52 个）+ 真实域名池 + 70% 空描述 + 80% 空标签 + `categoryId` 每 12 条重复 | 随手收藏、很少写备注的用户 |
| **mid** | 同上站点名/域名池，但描述 **30% 空 / 55% 复用真实描述句 / 15% 随机中文**，标签 40% 为空 | **典型真实用户**（会写备注但有重复） |
| **high** | name/url/description **全部随机字符**生成，`id` 亦随机 | 最坏情况边界；等价于用户给每条收藏都写了互不重复的长描述 |

**三档差异的关键**：原始 JSON 体积只差 **24%**（low 433K → high 537K 字符 @2000 条），
但压缩后差 **3.6 倍**（75K → 272K）。原因是 gzip 依赖重复模式：
真实数据的 `categoryId` 重复几十次、URL 前缀相同、描述整句复用，这些冗余被 LZ77 字典吃掉；
全随机数据无冗余可压。

> **给后续复现者的提醒**：构造合成数据时**必须显式声明熵档位**。
> 全随机数据只能当**最坏情况边界**，不能当典型值 —— 初版测算正是踩了这个坑（见 §9.1）。

### B.3 其他实测项

| 数据 | 方法 |
| --- | --- |
| 分类 67~74 字符 | 真实 `Category` 对象序列化 |
| 单词 49 个 / 640 字符 | 读 `src/data/words.ts` 实际条目数 |
| 美化放大 1.52 | `JSON.stringify(x, null, 2).length / JSON.stringify(x).length`，种子数据实测 |
| 真实种子参照 | 46 条真实种子数据 gzip 比 **0.261**，介于 mid(0.170) 与 high(0.299) 之间 |

*文档结束 · 拾页 NavHub · 数据保存与迁移技术方案*
