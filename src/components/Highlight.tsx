interface HighlightProps {
  text: string;
  query: string;
}

/** 转义正则元字符，避免用户输入 "c++" 之类内容时正则报错。 */
function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 把 text 中命中 query 的片段包成 <mark>，实现搜索高亮。 */
export function Highlight({ text, query }: HighlightProps) {
  const keyword = query.trim();
  if (!keyword || !text) {
    return <>{text}</>;
  }

  const pattern = new RegExp(`(${escapeRegExp(keyword)})`, 'gi');
  const parts = text.split(pattern);

  return (
    <>
      {parts.map((part, index) =>
        part.toLowerCase() === keyword.toLowerCase() ? (
          <mark
            key={index}
            className="rounded-sm bg-butter px-0.5 text-ink-fixed"
          >
            {part}
          </mark>
        ) : (
          <span key={index}>{part}</span>
        ),
      )}
    </>
  );
}
