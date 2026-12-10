import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RouteName, SortMode } from '../types';

/**
 * 极简 hash 路由。
 *
 * 为什么不用 react-router：项目是纯静态部署（vite base: './'），
 * history 路由刷新会 404、需要服务端 rewrite 配置；hash 路由零依赖、
 * 任意静态托管都能直接用，代价只是 URL 里多个 # —— 这个项目没有 SEO 诉求。
 */
export interface RouteState {
  name: RouteName;
  /**
   * 当前选中的一级分类 id。
   * 空串表示「URL 没指定」：由调用方解析成第一个一级分类，
   * 这样刷新后默认选中的就是第一个分类（AI 工具），而不是「全部」。
   */
  category: string;
  /** 当前选中的二级分类 id；空串表示「该一级分类下的全部收藏」。 */
  sub: string;
  sort: SortMode;
  query: string;
}

const ROUTES: RouteName[] = ['home', 'explore', 'rank', 'tags', 'settings'];
const SORTS: SortMode[] = ['visits-desc', 'visits-asc', 'order-asc'];

const DEFAULT_ROUTE: RouteState = {
  name: 'home',
  category: '',
  sub: '',
  sort: 'visits-desc',
  query: '',
};

function isRouteName(value: string): value is RouteName {
  return (ROUTES as string[]).includes(value);
}

function isSortMode(value: string): value is SortMode {
  return (SORTS as string[]).includes(value);
}

/**
 * 解析 hash 为路由状态。
 * 任何非法值都回退到默认值，绝不抛异常 —— hash 可能来自用户手改或外部链接。
 */
export function parseHash(hash: string): RouteState {
  const raw = hash.replace(/^#/, '');
  const [pathPart, queryPart = ''] = raw.split('?');
  const segment = pathPart.replace(/^\/+/, '').split('/')[0] ?? '';
  const params = new URLSearchParams(queryPart);

  const sort = params.get('sort') ?? '';
  return {
    name: isRouteName(segment) ? segment : 'home',
    category: params.get('category') ?? '',
    sub: params.get('sub') ?? '',
    sort: isSortMode(sort) ? sort : DEFAULT_ROUTE.sort,
    query: params.get('q') ?? '',
  };
}

/** 把路由状态序列化为 hash。默认值不写入 URL，保持链接简短。 */
export function buildHash(state: Partial<RouteState>): string {
  const merged = { ...DEFAULT_ROUTE, ...state };
  const params = new URLSearchParams();
  if (merged.category) {
    params.set('category', merged.category);
  }
  if (merged.sub) {
    params.set('sub', merged.sub);
  }
  if (merged.sort !== DEFAULT_ROUTE.sort) {
    params.set('sort', merged.sort);
  }
  if (merged.query) {
    params.set('q', merged.query);
  }
  const query = params.toString();
  return `#/${merged.name}${query ? `?${query}` : ''}`;
}

export function useRoute() {
  const [route, setRoute] = useState<RouteState>(() => parseHash(window.location.hash));

  useEffect(() => {
    const handleHashChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, []);

  /**
   * 跳转到指定路由。
   * replace=true 用于筛选条件变化：避免用户连点筛选后要按十几次后退才能回到首页。
   */
  const navigate = useCallback((next: Partial<RouteState>, options?: { replace?: boolean }) => {
    const target = buildHash(next);
    if (options?.replace) {
      window.history.replaceState(null, '', target);
      setRoute(parseHash(target));
      return;
    }
    if (window.location.hash === target) {
      return;
    }
    window.location.hash = target;
  }, []);

  /** 在当前路由基础上更新部分参数（筛选、排序、搜索），默认 replace。 */
  const patch = useCallback(
    (next: Partial<RouteState>) => {
      const current = parseHash(window.location.hash);
      navigate({ ...current, ...next }, { replace: true });
    },
    [navigate],
  );

  return useMemo(() => ({ route, navigate, patch }), [route, navigate, patch]);
}
