/* eslint-disable react-refresh/only-export-components -- Provider and its public hooks form one navigation API. */
import { createContext, useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { parentRoute, parseRoute, routeHash, routePath, sameRoute, type AppRoute, type Entry, type Stack } from './stack-model';
import { createClientId } from '../lib/client-id';
export type { AppRoute } from './stack-model';

type Navigation = { route: AppRoute; back: () => void; navigate: (route: AppRoute) => void; canGoBack: boolean; backToPlatform: () => void };
type PanelContextValue = { entry: Entry; setPanel: (viewId: string, key: string, initial: unknown, value: SetStateAction<unknown>) => void };
const NavigationContext = createContext<Navigation | null>(null);
const PanelContext = createContext<PanelContextValue | null>(null);
const id = createClientId;
const makeEntry = (route: AppRoute): Entry => ({ id: id(), viewId: id(), route, panels: {} });
type Position = { x: number; y: number; elements: { element: Element; x: number; y: number }[] };

export function NavigationStack({ children, overlay }: { children: (route: AppRoute) => ReactNode; overlay?: (route: AppRoute) => ReactNode }) {
  const [stack, setStack] = useState<Stack>(() => ({ entries: routePath(parseRoute(window.location.hash)).map(makeEntry), index: routePath(parseRoute(window.location.hash)).length - 1 }));
  const latest = useRef(stack);
  const owner = useRef(id());
  const roots = useRef(new Map<string, HTMLDivElement>());
  const positions = useRef(new Map<string, Position>());
  const current = stack.entries[stack.index];
  function capture() {
    const entry = latest.current.entries[latest.current.index];
    const root = roots.current.get(entry.viewId);
    positions.current.set(entry.id, { x: window.scrollX, y: window.scrollY, elements: root ? [...root.querySelectorAll('*')].filter(el => el.scrollHeight > el.clientHeight || el.scrollWidth > el.clientWidth).map(element => ({ element, x: element.scrollLeft, y: element.scrollTop })) : [] });
    root?.querySelectorAll('video,audio').forEach(media => (media as HTMLMediaElement).pause());
    if (document.fullscreenElement && root?.contains(document.fullscreenElement)) void document.exitFullscreen().catch(() => undefined);
  }
  function publish(next: Stack, mode: 'push' | 'replace' | 'none') {
    latest.current = next;
    const entry = next.entries[next.index];
    if (mode !== 'none') window.history[mode === 'push' ? 'pushState' : 'replaceState']({ navigationOwner: owner.current, entryId: entry.id }, '', routeHash(entry.route));
    setStack(next);
  }
  function treeFor(route: AppRoute): Stack {
    const entriesByHref = new Map(latest.current.entries.map(entry => [routeHash(entry.route), entry]));
    const entries = routePath(route).map(node => entriesByHref.get(routeHash(node)) ?? makeEntry(node));
    return { entries, index: entries.length - 1 };
  }
  function navigate(route: AppRoute) {
    if (sameRoute(latest.current.entries[latest.current.index].route, route)) return;
    capture();
    publish(treeFor(route), 'replace');
  }
  function back() {
    const parent = parentRoute(latest.current.entries[latest.current.index].route);
    if (parent) navigate(parent);
  }
  function backToPlatform() {
    navigate({ page: 'home' });
  }
  function setPanel(viewId: string, key: string, initial: unknown, action: SetStateAction<unknown>) {
    const state = latest.current;
    const entry = state.entries[state.index];
    if (entry.viewId !== viewId) return;
    const previous = key in entry.panels ? entry.panels[key] : initial;
    const value = typeof action === 'function' ? action(previous) : action;
    if (Object.is(previous, value)) return;
    const updated = { ...entry, panels: { ...entry.panels, [key]: value } };
    publish({ ...state, entries: state.entries.map((item, index) => index === state.index ? updated : item) }, 'replace');
  }
  // Claim the initial browser entry before the page can receive navigation input.
  // A passive effect here leaves a small window where the first app entry has no
  // owner, which desynchronizes the browser and in-memory stacks after a return.
  useLayoutEffect(() => {
    window.history.replaceState({ navigationOwner: owner.current, entryId: latest.current.entries[latest.current.index].id }, '', routeHash(latest.current.entries[latest.current.index].route));
  }, []);
  const onPopState = useEffectEvent(() => back());
  const onHashChange = useEffectEvent(() => navigate(parseRoute(window.location.hash)));
  useEffect(() => {
    const previousRestoration = window.history.scrollRestoration;
    Reflect.set(window.history, 'scrollRestoration', 'manual');
    window.addEventListener('popstate', onPopState);
    window.addEventListener('hashchange', onHashChange);
    return () => { window.removeEventListener('popstate', onPopState); window.removeEventListener('hashchange', onHashChange); Reflect.set(window.history, 'scrollRestoration', previousRestoration); };
  }, []);
  useLayoutEffect(() => {
    const position = positions.current.get(current.id);
    const frame = requestAnimationFrame(() => {
      window.scrollTo(position?.x ?? 0, position?.y ?? 0);
      position?.elements.forEach(({ element, x, y }) => { element.scrollLeft = x; element.scrollTop = y; });
    });
    return () => cancelAnimationFrame(frame);
  }, [current.id]);
  return <><div data-navigation-page={current.route.page} ref={element => { if (element) roots.current.set(current.viewId, element); else roots.current.delete(current.viewId); }} style={{ display: 'contents' }}><NavigationContext.Provider value={{ route: current.route, navigate, back, canGoBack: Boolean(parentRoute(current.route)), backToPlatform }}><PanelContext.Provider value={{ entry: current, setPanel }}>{children(current.route)}</PanelContext.Provider></NavigationContext.Provider></div>{overlay && <NavigationContext.Provider value={{ route: current.route, navigate, back, canGoBack: Boolean(parentRoute(current.route)), backToPlatform }}><PanelContext.Provider value={{ entry: current, setPanel }}>{overlay(current.route)}</PanelContext.Provider></NavigationContext.Provider>}</>;
}

export function useNavigationStack() {
  const value = useContext(NavigationContext);
  if (!value) throw new Error('useNavigationStack requires NavigationStack');
  return value;
}
export function useStackPanel<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const value = useContext(PanelContext);
  if (!value) throw new Error('useStackPanel requires NavigationStack');
  const panel = key in value.entry.panels ? value.entry.panels[key] as T : initial;
  return [panel, action => value.setPanel(value.entry.viewId, key, initial, action as SetStateAction<unknown>)];
}
