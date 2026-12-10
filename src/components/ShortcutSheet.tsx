import { Modal } from './Modal';

interface ShortcutSheetProps {
  isOpen: boolean;
  onClose: () => void;
}

/** 一条快捷键。 */
interface Shortcut {
  keys: string[];
  description: string;
}

/**
 * 快捷键速查表。
 *
 * ## 为什么用 `?` 呼出
 *
 * `?`（Shift + /）没有任何浏览器原生绑定，不存在冲突；
 * 而 F1 在很多环境里被系统或浏览器占用，`?` 更安全。
 */
const SHORTCUTS: { group: string; items: Shortcut[] }[] = [
  {
    group: '全局',
    items: [
      { keys: ['/'], description: '打开命令面板' },
      { keys: ['Ctrl', 'Cmd', 'K'], description: '打开命令面板' },
      { keys: ['?'], description: '打开这张速查表' },
      { keys: ['Esc'], description: '关闭弹窗 / 清空搜索' },
    ],
  },
  {
    group: '命令面板',
    items: [
      { keys: ['↑', '↓'], description: '上下选择' },
      { keys: ['Enter'], description: '执行选中的命令或打开收藏' },
      { keys: ['Esc'], description: '关闭面板' },
    ],
  },
  {
    group: '探索页',
    items: [
      { keys: ['拖拽'], description: '在「手动顺序」排序下拖动卡片调整顺序' },
      { keys: ['↑', '↓'], description: '卡片上的上移 / 下移按钮（键盘可达）' },
    ],
  },
];

/** 快捷键速查表。 */
export function ShortcutSheet({ isOpen, onClose }: ShortcutSheetProps) {
  return (
    <Modal isOpen={isOpen} title="快捷键" onClose={onClose} maxWidthClass="max-w-lg">
      <div className="flex flex-col gap-5">
        {SHORTCUTS.map((group) => (
          <section key={group.group}>
            <h3 className="text-sm font-extrabold">{group.group}</h3>
            <ul className="mt-2 flex flex-col gap-1.5">
              {group.items.map((item) => (
                <li
                  key={item.description}
                  className="flex items-center justify-between gap-3 rounded-lg border-2 border-ink bg-surface px-3 py-2"
                >
                  <span className="text-sm text-ink-secondary">{item.description}</span>
                  <span className="flex shrink-0 gap-1">
                    {item.keys.map((key) => (
                      <kbd
                        key={key}
                        className="rounded-md border-2 border-ink bg-page px-1.5 py-0.5 font-mono text-xs font-bold text-ink"
                      >
                        {key}
                      </kbd>
                    ))}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Modal>
  );
}
