import { Accuracy, Device, GetCurrentLocationPermissionError } from '@apps-in-toss/web-framework';
import type { Fix, LatLng } from '../../shared/locate.ts';

const TIMEOUT = 10_000;

const timeout = <T,>(p: Promise<T>) =>
  Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error('timeout')), TIMEOUT))]);

function browserFix(): Promise<Fix | null> {
  if (!navigator.geolocation) return Promise.resolve(null);
  return new Promise((ok) => navigator.geolocation.getCurrentPosition(
    (p) => ok({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
    () => ok(null),
    { enableHighAccuracy: true, timeout: TIMEOUT, maximumAge: 15_000 },
  ));
}

/** 지금 위치. 권한을 거절하면 'denied', 지하 등에서 못 잡으면 null */
export async function getFix(): Promise<Fix | 'denied' | null> {
  try {
    const l = await timeout(Device.getLocation({ accuracy: Accuracy.High }));
    return { lat: l.coords.latitude, lng: l.coords.longitude, accuracy: l.coords.accuracy };
  } catch (e) {
    if (e instanceof GetCurrentLocationPermissionError) return 'denied';
    return browserFix(); // 토스 앱 밖(개발용 브라우저)
  }
}

let coords: Promise<Record<string, LatLng>> | null = null;
/** 역 좌표(서울시 역사마스터 정보). 위치를 처음 찾을 때 한 번 불러온다. */
export const loadCoords = () => (coords ??= import('../../shared/coords.json').then((m) => m.default as unknown as Record<string, LatLng>));
