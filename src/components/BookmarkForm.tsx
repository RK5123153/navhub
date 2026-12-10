import { useEffect, useMemo, useState, type FormEvent, type KeyboardEvent } from 'react';
import { X } from 'lucide-react';
import {
  MAX_TAG_LENGTH,
  MAX_TAGS_PER_BOOKMARK,
  UNCATEGORIZED_ID,
} from '../constants';
import { useOffline } from '../api/offline';
import type { Bookmark, BookmarkInput, Category } from '../types';
import { getUrlIssue, normalizeUrl, type UrlIssue } from '../utils/url';
import { Modal } from './Modal';

interface BookmarkFormProps {
  isOpen: boolean;
  /** 传入则为编辑模式，null 为新增模式。 */
  initial: Bookmark | null;
  categories: Category[];
  /** 已有标签，用于输入时给出候选（点一下就能加）。 */
  knownTags: string[];
  /**
   * 返回 false 表示保存失败，此时弹窗保持打开以便用户处理。
   *
   * 改成异步：写操作要先等后端事务成功，才能算「保存了」。
   */
  onSubmit: (input: BookmarkInput) => Promise<boolean>;
  onClose: () => void;
}

interface FormErrors {
  name?: string;
  url?: string;
  categoryId?: string;
  tags?: string;
}

/** 被拒原因 → 用户看得懂的提示，避免所有情况都只显示一句"网址不合法"。 */
const URL_ISSUE_MESSAGES: Record<UrlIssue, string> = {
  empty: '网址不能为空',
  'unsupported-protocol': '只支持 http/https 网址',
  'email-like': '看起来是邮箱地址，这里只支持 http/https 网址',
  invalid: '请输入合法的网址，例如 github.com',
};

const EMPTY_FORM: BookmarkInput = {
  name: '',
  url: '',
  description: '',
  notes: '',
  categoryId: UNCATEGORIZED_ID,
  tags: [],
  inbox: false,
};

/** 新增 / 编辑收藏的弹窗表单，带必填与 URL 合法性校验。 */
export function BookmarkForm({
  isOpen,
  initial,
  categories,
  knownTags,
  onSubmit,
  onClose,
}: BookmarkFormProps) {
  const [form, setForm] = useState<BookmarkInput>(EMPTY_FORM);
  const [errors, setErrors] = useState<FormErrors>({});
  const [tagDraft, setTagDraft] = useState('');
  /** 离线只读时不能保存：按钮直接禁用，而不是点了才报错。 */
  const offline = useOffline();

  /**
   * 分类下拉的选项：把两级分类拍平成带缩进前缀的列表。
   * 用「一级 / 二级」的前缀表达层级，比 optgroup 更省空间且顺序可控。
   */
  const categoryOptions = useMemo(() => {
    const roots = categories.filter((category) => category.parentId === null);
    const options: { id: string; label: string }[] = [];
    for (const root of roots) {
      options.push({ id: root.id, label: root.name });
      for (const child of categories.filter((category) => category.parentId === root.id)) {
        options.push({ id: child.id, label: `　${child.name}` });
      }
    }
    return options;
  }, [categories]);

  // 每次打开弹窗时用初始值重置表单，避免上一次输入残留。
  useEffect(() => {
    if (!isOpen) {
      return;
    }
    if (initial) {
      setForm({
        name: initial.name,
        url: initial.url,
        description: initial.description,
        notes: initial.notes,
        categoryId: initial.categoryId,
        tags: initial.tags,
        inbox: initial.inbox,
      });
    } else {
      setForm({
        ...EMPTY_FORM,
        categoryId: categoryOptions[0]?.id ?? UNCATEGORIZED_ID,
      });
    }
    setErrors({});
    setTagDraft('');
  }, [isOpen, initial, categories]);

  /** 追加标签：去重（大小写不敏感）+ 数量上限。返回是否成功，失败时给出原因。 */
  const addTag = (raw: string): boolean => {
    const tag = raw.trim().slice(0, MAX_TAG_LENGTH);
    if (!tag) {
      return false;
    }
    if (form.tags.some((item) => item.toLowerCase() === tag.toLowerCase())) {
      setTagDraft('');
      return false;
    }
    if (form.tags.length >= MAX_TAGS_PER_BOOKMARK) {
      setErrors((prev) => ({ ...prev, tags: `最多 ${MAX_TAGS_PER_BOOKMARK} 个标签` }));
      return false;
    }
    setForm((prev) => ({ ...prev, tags: [...prev.tags, tag] }));
    setErrors((prev) => ({ ...prev, tags: undefined }));
    setTagDraft('');
    return true;
  };

  const removeTag = (tag: string) => {
    setForm((prev) => ({ ...prev, tags: prev.tags.filter((item) => item !== tag) }));
  };


  const handleTagKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Enter / 逗号 / 空格 都表示"这个标签写完了"，避免用户必须去点按钮。
    if (event.key === 'Enter' || event.key === ',' || event.key === '，') {
      event.preventDefault();
      addTag(tagDraft);
      return;
    }
    // 退格删最后一个标签：输入框已空时按退格，删掉刚加的标签。
    if (event.key === 'Backspace' && !tagDraft && form.tags.length > 0) {
      removeTag(form.tags[form.tags.length - 1]);
    }
  };

  const validate = (): boolean => {
    const nextErrors: FormErrors = {};
    if (!form.name.trim()) {
      nextErrors.name = '站名不能为空';
    }
    const urlIssue = getUrlIssue(form.url);
    if (urlIssue) {
      nextErrors.url = URL_ISSUE_MESSAGES[urlIssue];
    }
    if (!categories.some((category) => category.id === form.categoryId)) {
      nextErrors.categoryId = '请选择分类';
    }
    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!validate()) {
      return;
    }
    // 输入框里还没"回车确认"的标签也算进去，避免用户漏点添加就直接提交。
    const pendingTag = tagDraft.trim();
    const tags = pendingTag
      ? [...form.tags, pendingTag.slice(0, MAX_TAG_LENGTH)].filter(
          (tag, index, list) =>
            list.findIndex((item) => item.toLowerCase() === tag.toLowerCase()) === index,
        )
      : form.tags;

    const saved = await onSubmit({
      ...form,
      tags,
      // 提交前统一补全协议，保证存储的是完整可点击的地址。
      url: normalizeUrl(form.url),
    });
    // 保存失败时不关闭弹窗，用户的输入不能丢。
    if (saved) {
      onClose();
    }
  };

  // 候选标签：排除已选的，按使用频率已排序，取前若干个避免撑爆表单。
  const suggestedTags = knownTags
    .filter((tag) => !form.tags.some((item) => item.toLowerCase() === tag.toLowerCase()))
    .slice(0, 10);

  return (
    <Modal
      isOpen={isOpen}
      title={initial ? `编辑「${initial.name}」` : '新增收藏'}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        <div>
          <label htmlFor="bookmark-name" className="stamp-label">
            站名 *
          </label>
          <input
            id="bookmark-name"
            className="stamp-input"
            value={form.name}
            onChange={(event) => setForm({ ...form, name: event.target.value })}
            placeholder="例如：GitHub"
            autoFocus
          />
          {errors.name && <p className="mt-1 text-xs font-bold text-coral">{errors.name}</p>}
        </div>

        <div>
          <label htmlFor="bookmark-url" className="stamp-label">
            网址 *
          </label>
          <input
            id="bookmark-url"
            className="stamp-input font-mono"
            value={form.url}
            onChange={(event) => setForm({ ...form, url: event.target.value })}
            placeholder="github.com（不填协议会自动补 https://）"
          />
          {errors.url && <p className="mt-1 text-xs font-bold text-coral">{errors.url}</p>}
        </div>

        <div>
          <label htmlFor="bookmark-category" className="stamp-label">
            分类 *
          </label>
          <select
            id="bookmark-category"
            className="stamp-input"
            value={form.categoryId}
            onChange={(event) => setForm({ ...form, categoryId: event.target.value })}
          >
            {categoryOptions.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
          {errors.categoryId && (
            <p className="mt-1 text-xs font-bold text-coral">{errors.categoryId}</p>
          )}
        </div>

        <div>
          <label htmlFor="bookmark-description" className="stamp-label">
            一句话描述
          </label>
          <textarea
            id="bookmark-description"
            className="stamp-input min-h-[5rem] resize-y"
            value={form.description}
            onChange={(event) => setForm({ ...form, description: event.target.value })}
            placeholder="这个网站是做什么的？方便以后搜索。"
          />
        </div>

        {/*
          备注：与描述分开。描述回答「这是什么」，备注回答「我为什么留着它、
          里面有什么值得记的」。备注进全文检索索引——很多年以后能想起来的
          往往不是站点名，而是当时写的那句话。
        */}
        <div>
          <label htmlFor="bookmark-notes" className="stamp-label">
            备注 / 摘录
          </label>
          <textarea
            id="bookmark-notes"
            className="stamp-input min-h-[4rem] resize-y"
            value={form.notes ?? ''}
            onChange={(event) => setForm({ ...form, notes: event.target.value })}
            placeholder="为什么收藏它？或者摘录一段关键内容。"
          />
        </div>

        <label className="flex cursor-pointer items-center gap-2 rounded-lg border-2 border-ink bg-page px-3 py-2">
          <input
            type="checkbox"
            checked={form.inbox ?? false}
            onChange={(event) => setForm({ ...form, inbox: event.target.checked })}
            className="shrink-0 accent-coral"
          />
          <span className="text-sm">
            <strong className="font-extrabold">放进「稍后阅读收集箱」</strong>
            <span className="mt-0.5 block text-xs text-ink-secondary">
              收集箱里的收藏不出现在正常列表里，归档到分类后才回去。
            </span>
          </span>
        </label>

        {/* 标签：跨分类的第二个维度，输入回车即添加 */}
        <div>
          <label htmlFor="bookmark-tag" className="stamp-label">
            标签（回车添加，可多个）
          </label>
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border-2 border-ink bg-page px-2 py-1.5 shadow-stamp-sm focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[#F97316]">
            {form.tags.map((tag) => (
              <span key={tag} className="stamp-tag bg-butter text-ink-fixed">
                {tag}
                <button
                  type="button"
                  onClick={() => removeTag(tag)}
                  aria-label={`移除标签 ${tag}`}
                  className="rounded-sm p-0.5 hover:bg-ink hover:text-cream-fixed"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
            <input
              id="bookmark-tag"
              className="min-w-[6rem] flex-1 bg-transparent py-0.5 text-sm text-ink outline-none placeholder:text-ink-tertiary"
              value={tagDraft}
              onChange={(event) => setTagDraft(event.target.value)}
              onKeyDown={handleTagKeyDown}
              placeholder={form.tags.length ? '' : '例如：免费、开源'}
              maxLength={MAX_TAG_LENGTH}
            />
          </div>
          {errors.tags && <p className="mt-1 text-xs font-bold text-coral">{errors.tags}</p>}
          {suggestedTags.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-ink-tertiary">
                常用
              </span>
              {suggestedTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => addTag(tag)}
                  className="rounded-full border-2 border-ink bg-surface px-2 py-0.5 text-xs font-bold text-ink transition-colors hover:bg-butter hover:text-ink-fixed"
                >
                  + {tag}
                </button>
              ))}
            </div>
          )}
        </div>


        <div className="mt-1 flex flex-wrap justify-end gap-2">
          <button type="button" className="stamp-btn stamp-btn-ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="submit"
            className="stamp-btn stamp-btn-primary disabled:cursor-not-allowed disabled:opacity-60"
            disabled={offline}
            title={offline ? '离线只读，暂时不能保存' : undefined}
          >
            {initial ? '保存修改' : '添加'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
