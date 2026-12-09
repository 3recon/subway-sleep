import { useEffect, useState } from 'react';
import type { Train } from '../../shared/engine.ts';
import { API } from './network';

/** 여러 노선의 지금 열차 위치. 서버가 노선별로 20초 캐시하므로 여러 화면이 불러도 호출이 늘지 않는다. */
export function useLiveTrains(lines: string[], every = 30_000): Map<string, Train[]> | null {
  const key = [...new Set(lines)].sort().join(',');
  const [data, setData] = useState<{ key: string; trains: Map<string, Train[]> } | null>(null);
  useEffect(() => {
    if (!key) return;
    let dead = false;
    let id: ReturnType<typeof setTimeout>;
    const load = async () => {
      const list = key.split(',');
      const res = await Promise.all(list.map((l) =>
        fetch(`${API}/api/positions?line=${l}`, { signal: AbortSignal.timeout(8000) })
          .then((r) => (r.ok ? r.json() : null), () => null)));
      if (dead) return;
      const trains = new Map<string, Train[]>();
      list.forEach((l, i) => { if (res[i]) trains.set(l, res[i].trains); });
      setData({ key, trains });
      id = setTimeout(load, every);
    };
    load();
    return () => { dead = true; clearTimeout(id); };
  }, [key, every]);
  return data?.key === key ? data.trains : null;
}

/** every 밀리초마다 바뀌는 현재 시각 */
export function useNow(every = 5000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}
