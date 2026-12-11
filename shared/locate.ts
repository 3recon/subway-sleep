import type { Leg } from './route.ts';

export type LatLng = [number, number];
export interface Fix { lat: number; lng: number; /** 오차 반경(m) */ accuracy: number }
export interface Spot { leg: number; index: number; name: string; meters: number }

/** GPS 오차가 이보다 크면(지하 등) 위치를 믿지 않는다. */
export const MAX_ACCURACY = 200;
/** 역에서 이만큼 안이면 그 역에 있다고 본다(오차가 크면 오차의 1.5배까지). */
export const NEAR_METERS = 400;

/** 두 좌표 사이 거리(m) */
export function distance([lat1, lng1]: LatLng, [lat2, lng2]: LatLng): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lng2 - lng1) * r) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(a));
}

/** 이번 구간부터 남은 경로의 역들. 환승역은 앞 구간의 끝으로 한 번만 넣는다. */
export function stopsFrom(legs: Leg[], fromLeg: number): Omit<Spot, 'meters'>[] {
  const out: Omit<Spot, 'meters'>[] = [];
  legs.forEach((leg, l) => {
    if (l < fromLeg) return;
    leg.names.forEach((name, index) => { if (!(l > fromLeg && index === 0)) out.push({ leg: l, index, name }); });
  });
  return out;
}

/**
 * GPS 위치가 남은 경로의 어느 역에 있는지 찾는다. 오차가 크거나(지하)
 * 경로의 어느 역과도 멀면 null — 그때는 사용자에게 직접 고르게 한다.
 */
export function nearestStop(legs: Leg[], fromLeg: number, coords: Record<string, LatLng>, fix: Fix): Spot | null {
  if (!(fix.accuracy <= MAX_ACCURACY)) return null;
  let best: Spot | null = null;
  for (const s of stopsFrom(legs, fromLeg)) {
    const at = coords[legs[s.leg].path[s.index]];
    if (!at) continue;
    const meters = distance([fix.lat, fix.lng], at);
    if (!best || meters < best.meters) best = { ...s, meters };
  }
  return best && best.meters <= Math.max(NEAR_METERS, fix.accuracy * 1.5) ? best : null;
}
