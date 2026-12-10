import { useEffect, useState } from 'react';
import { Check, Lock, Pencil, Plus, Trash2, X } from 'lucide-react';
import { PERSIST_ERROR_MESSAGE, UNCATEGORIZED_ID, UNCATEGORIZED_NAME } from '../constants';
import type { Category } from '../types';
import { Modal } from './Modal';

interface CategoryManagerProps {
  isOpen: boolean;
  categories: Category[];
  countByCategoryId: Map<string, number>;
  /**
   * 返回 false 表示未生效（重名 / 空值 / 落盘失败），调用方据此保留输入并提示。
   *
   * 改成异步：写操作要先等后端事务成功，才能算「保存了」。
   */
  onAdd: (name: string) => Promise<boolean>;
  onRename: (id: string, name: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
  onClose: () => void;
}

/** 分类名比较：大小写不敏感，避免「AI 工具」与「ai 工具」并存。 */
function isSameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** 分类管理：新增、重命名、删除（删除时其下收藏移入「未分类」）。 */
export function CategoryManager({
  isOpen,
  categories,
  countByCategoryId,
  onAdd,
  onRename,
  onDelete,
  onClose,
}: CategoryManagerProps) {
  const [newName, setNewName] = useState('');
  const [addError, setAddError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [renameError, setRenameError] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setNewName('');
      setAddError('');
      setEditingId(null);
      setEditingName('');
      setRenameError('');
      setConfirmDeleteId(null);
      setDeleteError('');
    }
  }, [isOpen]);

  const handleAdd = async () => {
    const trimmed = newName.trim();
    if (!trimmed) {
      setAddError('分类名不能为空');
      return;
    }
    if (categories.some((category) => isSameName(category.name, trimmed))) {
      setAddError('已存在同名分类');
      return;
    }
    if (!(await onAdd(trimmed))) {
      // store 侧校验通过但落盘失败：保留输入，让用户能看到发生了什么。
      setAddError(PERSIST_ERROR_MESSAGE);
      return;
    }
    setNewName('');
    setAddError('');
  };

  /** 提交重命名；失败时保持编辑态并给出原因，不静默退出。 */
  const commitRename = async () => {
    if (!editingId) {
      return;
    }
    const trimmed = editingName.trim();
    if (!trimmed) {
      setRenameError('分类名不能为空');
      return;
    }
    if (categories.some((c) => c.id !== editingId && isSameName(c.name, trimmed))) {
      setRenameError('已存在同名分类');
      return;
    }
    if (!(await onRename(editingId, trimmed))) {
      setRenameError(PERSIST_ERROR_MESSAGE);
      return;
    }
    setEditingId(null);
    setEditingName('');
    setRenameError('');
  };

  const cancelRename = () => {
    setEditingId(null);
    setEditingName('');
    setRenameError('');
  };

  return (
    <Modal isOpen={isOpen} title="分类管理" onClose={onClose} maxWidthClass="max-w-xl">
      <div className="flex flex-col gap-5">
        {/* 新增分类 */}
        <div>
          <label htmlFor="new-category" className="stamp-label">
            新增分类
          </label>
          <div className="flex gap-2">
            <input
              id="new-category"
              className="stamp-input"
              value={newName}
              onChange={(event) => {
                setNewName(event.target.value);
                setAddError('');
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  handleAdd();
                }
              }}
              placeholder="例如：灵感素材"
            />
            <button
              type="button"
              className="stamp-btn stamp-btn-butter shrink-0"
              onClick={handleAdd}
            >
              <Plus className="h-4 w-4" />
              添加
            </button>
          </div>
          {addError && <p className="mt-1 text-xs font-bold text-coral">{addError}</p>}
        </div>

        {/* 分类列表 */}
        <ul className="flex flex-col gap-2">
          {categories.map((category) => {
            const count = countByCategoryId.get(category.id) ?? 0;
            const isProtected = category.id === UNCATEGORIZED_ID;
            const isEditing = editingId === category.id;
            const isConfirming = confirmDeleteId === category.id;

            return (
              <li
                key={category.id}
                className="rounded-lg border-2 border-ink bg-page px-3 py-2 shadow-stamp-sm"
              >
                <div className="flex items-center gap-2">
                  {isEditing ? (
                    <input
                      className="stamp-input py-1"
                      value={editingName}
                      autoFocus
                      aria-label={`重命名 ${category.name}`}
                      onChange={(event) => {
                        setEditingName(event.target.value);
                        setRenameError('');
                      }}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          commitRename();
                        }
                      }}
                    />
                  ) : (
                    <span className="min-w-0 flex-1 truncate font-bold">{category.name}</span>
                  )}

                  <span className="shrink-0 rounded-full border-2 border-ink bg-surface px-2 py-0.5 font-mono text-xs tabular-nums text-ink-secondary">
                    {count}
                  </span>

                  {isProtected ? (
                    <span
                      className="inline-flex items-center gap-1 font-mono text-xs text-ink-tertiary"
                      title={`「${UNCATEGORIZED_NAME}」是兜底分类，不可修改`}
                    >
                      <Lock className="h-3.5 w-3.5" />
                      固定
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="stamp-icon-btn"
                        onClick={() => {
                          setEditingId(category.id);
                          setEditingName(category.name);
                          setRenameError('');
                          setConfirmDeleteId(null);
                        }}
                        aria-label={`重命名 ${category.name}`}
                        title="重命名"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        className="stamp-icon-btn hover:bg-coral"
                        onClick={() => {
                          setConfirmDeleteId(category.id);
                          setDeleteError('');
                          setEditingId(null);
                        }}
                        aria-label={`删除 ${category.name}`}
                        title="删除"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  )}
                </div>

                {isEditing && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    {renameError ? (
                      <p className="text-xs font-bold text-coral">{renameError}</p>
                    ) : (
                      <span className="text-xs text-ink-tertiary">回车确认</span>
                    )}
                    <span className="flex gap-2">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-lg border-2 border-ink bg-butter px-2 py-1 text-xs font-bold text-ink-fixed"
                        onClick={commitRename}
                      >
                        <Check className="h-3.5 w-3.5" />
                        保存
                      </button>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-lg border-2 border-ink bg-surface px-2 py-1 text-xs font-bold"
                        onClick={cancelRename}
                      >
                        <X className="h-3.5 w-3.5" />
                        取消
                      </button>
                    </span>
                  </div>
                )}

                {isConfirming && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 border-ink bg-butter px-3 py-2 text-ink-fixed">
                    <span className="text-xs font-bold">
                      删除后，其下 {count} 个收藏会移入「{UNCATEGORIZED_NAME}」。
                    </span>
                    <span className="flex gap-2">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-lg border-2 border-ink bg-cream-fixed px-2 py-1 text-xs font-bold"
                        onClick={async () => {
                          if (!(await onDelete(category.id))) {
                            setDeleteError(PERSIST_ERROR_MESSAGE);
                            return;
                          }
                          setConfirmDeleteId(null);
                          setDeleteError('');
                        }}
                      >
                        <Check className="h-3.5 w-3.5" />
                        确认删除
                      </button>
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-lg border-2 border-ink bg-cream-fixed px-2 py-1 text-xs font-bold"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          setDeleteError('');
                        }}
                      >
                        <X className="h-3.5 w-3.5" />
                        取消
                      </button>
                    </span>
                    {deleteError && (
                      <p className="w-full text-xs font-bold text-coral">{deleteError}</p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>

        <div className="flex justify-end">
          <button type="button" className="stamp-btn stamp-btn-ghost" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </Modal>
  );
}
