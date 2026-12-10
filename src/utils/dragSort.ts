/** 可排序条目：排序所需的最小字段。 */
export interface OrderableItem {
  id: string;
  /** 手动顺序，越小越靠前。 */
  order: number;
  createdAt: number;
}

/**
 * 计算一次拖拽（或一次上移/下移）后的新顺序。
 *
 * ## 输入是**全库**的顺序，不是当前视图
 *
 * 手动顺序是全局一条序列（见 utils/sort.ts 的说明）。因此拖动要算的是
 * 「把 A 挪到 B 的位置」在全局序列里的结果：中间的条目（可能当前看不见）
 * 都要跟着让位。只按可见的那几条算，序号会和别的分类撞车。
 *
 * ## 只返回受影响的那一段
 *
 * 序号必须保持连续。把 A 从第 3 位挪到第 1 位，受影响的只有这中间的 3 条；
 * 它们的序号重新连续编号，其余条目的序号一字不动。
 */
export function computeReorder(
  items: OrderableItem[],
  draggedId: string,
  targetId: string,
): { id: string; order: number }[] {
  const sorted = [...items].sort(
    (a, b) => a.order - b.order || a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  );
  const from = sorted.findIndex((item) => item.id === draggedId);
  const to = sorted.findIndex((item) => item.id === targetId);
  if (from < 0 || to < 0 || from === to) {
    return [];
  }
  const next = [...sorted];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);

  const low = Math.min(from, to);
  const high = Math.max(from, to);
  // 这一段原本的起始序号：重排后从这里开始连续编号。
  const startOrder = sorted[low].order;
  const pairs: { id: string; order: number }[] = [];
  for (let index = low; index <= high; index += 1) {
    pairs.push({ id: next[index].id, order: startOrder + (index - low) });
  }
  return pairs;
}
