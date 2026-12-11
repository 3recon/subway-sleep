import { useEffect, useMemo, useState } from 'react';
import { LINES } from '../../shared/lines.ts';
import type { Network } from '../../shared/network.ts';
import { findRoute, namesOf, type Route, type RouteMode } from '../../shared/route.ts';

export const API = import.meta.env.VITE_API_BASE ?? '';
const CACHE = 'network';

interface Loaded { network: Network; simulated: boolean }

function cached(): Loaded | null {
  try { return JSON.parse(localStorage.getItem(CACHE) ?? 'null'); } catch { return null; }
}

/** 서버가 실시간 API로 모은 노선도와, 실제 열차 움직임으로 배운 구간 시간 */
export function useNetwork() {
  const [data, setData] = useState<Loaded | null>(cached);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let dead = false;
    fetch(`${API}/api/network`, { signal: AbortSignal.timeout(10_000) })
      .then(async (res) => {
        const body = await res.json();
        if (!res.ok) throw new Error(body.error ?? '노선 정보를 받지 못했어요');
        return body as Loaded;
      })
      .then((d) => {
        if (dead) return;
        setData(d);
        setError(null);
        try { localStorage.setItem(CACHE, JSON.stringify(d)); } catch { /* 저장 공간 부족 */ }
      }, (e) => { if (!dead) setError(e.message); });
    return () => { dead = true; };
  }, []);
  return { network: data?.network ?? null, simulated: data?.simulated ?? false, error };
}

export interface StationName { name: string; lines: string[] }

/** 이름별 역 목록(가나다순)과 각 역의 노선 */
export function useStationNames(net: Network | null): StationName[] {
  return useMemo(() => {
    if (!net) return [];
    return [...namesOf(net)]
      .map(([name, ids]) => ({ name, lines: [...new Set(ids.map((id) => net.stations[id].line))].sort() }))
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }, [net]);
}

/** 한 노선의 역 이름(노선을 따라가는 순서) */
export interface LineStations { line: string; names: string[] }

/** 노선별 역 목록. 1~9호선, 그다음 나머지 노선 순서이고 역은 노선을 따라가는 순서다. */
export function useLineStations(net: Network | null): LineStations[] {
  return useMemo(() => {
    if (!net) return [];
    const nameOf = new Map<string, string>();
    for (const [name, ids] of namesOf(net)) for (const id of ids) nameOf.set(id, name);
    const ids = Object.keys(net.stations).sort();
    return Object.keys(LINES)
      .map((line) => ({ line, names: [...new Set(ids.filter((id) => net.stations[id].line === line).map((id) => nameOf.get(id)!).filter(Boolean))] }))
      .filter((l) => l.names.length);
  }, [net]);
}

/** 사용자가 고른 경로. 역은 이름으로 저장해 노선도가 바뀌어도 다시 계산할 수 있다. */
export interface RouteSpec { from: string; to: string; via: string[]; mode: RouteMode }

export const sameSpec = (a: RouteSpec, b: RouteSpec) =>
  a.from === b.from && a.to === b.to && a.mode === b.mode && a.via.join('>') === b.via.join('>');
export const specLabel = (s: RouteSpec) => [s.from, ...s.via, s.to].join(' → ');

export function useRoute(net: Network | null, spec: Partial<RouteSpec>): Route | null | undefined {
  const { from, to, mode = 'fast' } = spec;
  const via = (spec.via ?? []).filter(Boolean).join('>');
  return useMemo(() => {
    if (!net || !from || !to) return undefined;
    return findRoute(net, from, to, via ? via.split('>') : [], mode);
  }, [net, from, to, via, mode]);
}

function load(key: string): RouteSpec[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(list) ? list.filter((s) => typeof s?.from === 'string' && typeof s?.to === 'string' && Array.isArray(s.via)) : [];
  } catch {
    return [];
  }
}

/** 즐겨찾기와 최근 경로 */
export function useSavedRoutes() {
  const [favorites, setFavorites] = useState(() => load('routes:favorites'));
  const [recent, setRecent] = useState(() => load('routes:recent'));
  const store = (key: string, set: (l: RouteSpec[]) => void) => (list: RouteSpec[]) => {
    localStorage.setItem(key, JSON.stringify(list));
    set(list);
  };
  const saveFav = store('routes:favorites', setFavorites);
  const saveRecent = store('routes:recent', setRecent);
  return {
    favorites,
    recent: recent.filter((r) => !favorites.some((f) => sameSpec(f, r))),
    isFavorite: (s: RouteSpec) => favorites.some((f) => sameSpec(f, s)),
    toggleFavorite: (s: RouteSpec) =>
      saveFav(favorites.some((f) => sameSpec(f, s)) ? favorites.filter((f) => !sameSpec(f, s)) : [s, ...favorites].slice(0, 20)),
    removeFavorite: (s: RouteSpec) => saveFav(favorites.filter((f) => !sameSpec(f, s))),
    used: (s: RouteSpec) => saveRecent([s, ...recent.filter((r) => !sameSpec(r, s))].slice(0, 5)),
  };
}
