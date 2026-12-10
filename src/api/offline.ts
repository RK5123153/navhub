import { useSyncExternalStore } from 'react';

/**
 * 离线状态。
 *
 * ## 为什么用模块级变量 + useSyncExternalStore
 *
 * 离线这件事是**全局**的：后端不可达时，所有写操作入口都要禁用，
 * 顶部要挂横幅。它不属于任何一个组件的状态，放在模块里最自然；
 * `useSyncExternalStore` 让组件能像订阅普通 state 一样订阅它，
 * 又不会引入「组件卸载后 setState」那类警告。
 *
 * ## 什么时候置为离线
 *
 * 只有**网络层**失败（fetch 直接抛错）才算离线。
 * HTTP 4xx/5xx 是服务端明确答复了（口令不对、库坏了），不是离线，
 * 不能混为一谈——否则用户会看到「离线只读」横幅，而实际上是登录过期了。
 */

let offline = false;
const listeners = new Set<() => void>();

/** 更新离线状态；值没变时不触发订阅者（避免无谓重渲染）。 */
export function setOffline(value: boolean): void {
  if (offline === value) {
    return;
  }
  offline = value;
  listeners.forEach((listener) => listener());
}

/** 当前是否离线。 */
export function isOffline(): boolean {
  return offline;
}

/** 订阅离线状态变化。 */
export function subscribeOffline(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 组件里读离线状态。 */
export function useOffline(): boolean {
  return useSyncExternalStore(subscribeOffline, isOffline, () => false);
}
