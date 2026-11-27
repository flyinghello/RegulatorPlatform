export type AppRoute = {
  page: 'home' | 'live' | 'player' | 'explain' | 'qa' | 'quest' | 'analytics' | 'growth' | 'admin';
  section?: string;
  bookId?: string;
  hallId?: string;
  floor?: number;
  liveId?: string;
  replay?: { id: string; kind: 'live' | 'scheduled' | 'replay'; time: string; title: string; instructor: string; detail: string; url?: string; startTime?: string; endTime?: string; courseId?: string; courseVersion?: number };
};
export type Entry = { id: string; viewId: string; route: AppRoute; panels: Record<string, unknown> };
export type Stack = { entries: Entry[]; index: number };
const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function parseRoute(hash: string): AppRoute {
  const [page, section, bookId, ...remaining] = hash.replace(/^#/, '').split('/');
  if (page === 'admin') return { page, ...(section ? { section } : {}) };
  if (page === 'live' && section && !bookId && !remaining.length && uuidPattern.test(section)) return { page, liveId: section };
  if (page === 'explain') {
    if (!remaining.length && section === 'hall' && bookId && uuidPattern.test(bookId)) return { page, hallId: bookId };
    if (!remaining.length && section === 'floor' && /^[1-4]$/.test(bookId ?? '')) return { page, floor: Number(bookId) };
    return { page };
  }
  if (page === 'qa' && section === 'book' && bookId && uuidPattern.test(bookId))
    return { page, bookId };
  if (page === 'player' && section && /^[1-9]\d*$/.test(bookId ?? '')) {
    try {
      const courseId = decodeURIComponent(section);
      return { page, replay: { id: courseId, courseId, courseVersion: Number(bookId), kind: 'replay', time: '', title: '课程回放', instructor: '课程讲师', detail: '' } };
    } catch { return { page: 'home' }; }
  }
  return ['home', 'live', 'player', 'explain', 'qa', 'quest', 'analytics', 'growth'].includes(page)
    ? { page: page as AppRoute['page'] } : { page: 'home' };
}
export function routeHash(route: AppRoute) {
  if (route.page === 'live' && route.liveId && uuidPattern.test(route.liveId)) return `#live/${route.liveId}`;
  if (route.page === 'explain' && route.hallId && uuidPattern.test(route.hallId)) return `#explain/hall/${route.hallId}`;
  if (route.page === 'explain' && typeof route.floor === 'number' && Number.isInteger(route.floor) && route.floor >= 1 && route.floor <= 4) return `#explain/floor/${route.floor}`;
  if (route.page === 'qa' && route.bookId) return `#qa/book/${encodeURIComponent(route.bookId)}`;
  if (route.page === 'player' && route.replay?.courseId && route.replay.courseVersion) return `#player/${encodeURIComponent(route.replay.courseId)}/${route.replay.courseVersion}`;
  return `#${route.page}${route.page === 'admin' && route.section ? '/' + route.section : ''}`;
}
export function sameRoute(left: AppRoute, right: AppRoute) { return routeHash(left) === routeHash(right); }
export function parentRoute(route: AppRoute): AppRoute | null {
  if (route.page === 'home') return null;
  if (route.page === 'player') return { page: 'live' };
  if (route.page === 'explain' && (route.hallId || route.floor)) return { page: 'explain' };
  if (route.page === 'qa' && route.bookId) return { page: 'qa' };
  if (route.page === 'admin' && route.section) return { page: 'admin' };
  return { page: 'home' };
}
export function routePath(route: AppRoute): AppRoute[] {
  const path: AppRoute[] = [];
  for (let current: AppRoute | null = route; current; current = parentRoute(current)) path.unshift(current);
  return path;
}
export function pushEntry(stack: Stack, entry: Entry): Stack {
  return { entries: [...stack.entries.slice(0, stack.index + 1), entry], index: stack.index + 1 };
}
export function adoptEntry(entry: Entry): Stack { return { entries: [entry], index: 0 }; }
export function moveTo(stack: Stack, id: string): Stack {
  const index = stack.entries.findIndex(entry => entry.id === id);
  return index < 0 ? stack : { ...stack, index };
}
