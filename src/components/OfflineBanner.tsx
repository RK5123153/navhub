import { WifiOff } from 'lucide-react';

/**
 * 离线只读横幅。
 *
 * ## 为什么必须显眼
 *
 * 离线时前端读的是 IndexedDB 里的**缓存**，不是数据库里的最新状态。
 * 用户如果不知道这一点，会以为看到的列表就是当前数据——而恢复连接后
 * 内容会变，用户会以为数据丢了。所以横幅不能折叠、不能用小字。
 */
export function OfflineBanner() {
  return (
    <div className="flex items-center justify-center gap-2 border-b-2 border-ink bg-coral px-3 py-1.5 text-xs font-extrabold text-ink-fixed">
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      离线只读：连不上后端服务，现在看到的是上次缓存的数据，不能修改。
    </div>
  );
}
