import { Notification, User } from '@apps-in-toss/web-framework';
import { useCallback, useEffect, useRef, useState } from 'react';
import { progressNow, type Tracker } from '../../shared/engine.ts';
import { API } from './network';
const KEY = 'push';

/** off: 서버에 푸시 설정 없음 또는 사용자가 끔, dry-run: 서버 로그에만 남는 시험 모드 */
export type PushState = 'off' | 'connecting' | 'on' | 'dry-run' | 'denied' | 'error';
interface Link { id: string; mode: 'on' | 'dry-run' }
export interface PushConfig { mode: 'on' | 'dry-run' | 'off'; templateCode: string }

function call(path: string, method: string, body?: unknown) {
  return fetch(`${API}${path}`, {
    method, keepalive: true, signal: AbortSignal.timeout(8000),
    ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
}

export async function fetchPushConfig(): Promise<PushConfig> {
  const res = await call('/api/push', 'GET');
  if (!res.ok) throw new Error('push config');
  return res.json();
}

/** 토스 알림 동의 화면. 이미 동의했으면 바로 true. */
function agree(templateCode: string): Promise<boolean> {
  return new Promise((resolve, reject) => {
    let cleanup: (() => void) | undefined;
    const done = (f: () => void) => { f(); setTimeout(() => cleanup?.()); };
    cleanup = Notification.requestAgreement({
      options: { templateCode },
      onEvent: ({ type }) => done(() => resolve(type !== 'agreementRejected')),
      onError: (e) => done(() => reject(e)),
    });
  });
}

/** 서버는 노선·방향·역 목록만 받아 자기 노선도로 구간을 다시 만든다. */
const snapshot = (t: Tracker) => ({
  trip: { mode: t.trip.mode, lead: t.trip.lead, legs: t.trip.legs.map(({ updn, path }) => ({ updn, path })) },
  leg: t.leg, mode: t.mode, trainNo: t.trainNo, progress: progressNow(t, Date.now()),
  /** 사용자가 위치를 정해 줬으면 서버도 그 근처 열차를 찾는다. */
  placed: !!t.placedAt,
});

function loadLink(): Link | null {
  try { return JSON.parse(localStorage.getItem(KEY) ?? 'null'); } catch { return null; }
}

/** 진행 중인 알람을 서버에 맡겨, 앱이 꺼져도 푸시로 깨우게 한다. */
export function usePush(tracker: Tracker | null) {
  const [link, setLinkState] = useState<Link | null>(loadLink);
  const [state, setState] = useState<PushState>(() => link?.mode ?? 'off');
  const latest = useRef(tracker);
  latest.current = tracker;
  const run = useRef(0);

  const setLink = useCallback((l: Link | null) => {
    if (l) localStorage.setItem(KEY, JSON.stringify(l));
    else localStorage.removeItem(KEY);
    setLinkState(l);
  }, []);

  const connect = useCallback(async () => {
    const me = ++run.current;
    const set = (s: PushState) => { if (run.current === me) setState(s); };
    set('connecting');
    try {
      const config = await fetchPushConfig();
      if (config.mode === 'off') return set('off');
      if (config.mode === 'on' && !(await agree(config.templateCode))) return set('denied');
      for (let i = 0; i < 3 && run.current === me; i++) {
        if (i) await new Promise((r) => setTimeout(r, 3000));
        const t = latest.current;
        if (!t) return set('off');
        try {
          // 인증 코드는 한 번만 쓸 수 있어 시도할 때마다 새로 받는다.
          const code = config.mode === 'on' ? (await User.createAnonymousKeyAuthCode()).code : 'dry-run';
          const res = await call('/api/rides', 'POST', { code, ...snapshot(t) });
          if (!res.ok) continue;
          const { id } = await res.json();
          // 연결하는 사이 사용자가 알람을 끝냈으면 되돌린다.
          if (run.current !== me || !latest.current) return void call(`/api/rides/${id}`, 'DELETE').catch(() => {});
          setLink({ id, mode: config.mode });
          return set(config.mode);
        } catch { /* 다시 시도 */ }
      }
      set('error');
    } catch {
      set('error');
    }
  }, [setLink]);

  const disconnect = useCallback(() => {
    run.current++;
    const l = loadLink();
    if (l) call(`/api/rides/${l.id}`, 'DELETE').catch(() => {});
    setLink(null);
    setState('off');
  }, [setLink]);

  /** 앱에서 알람을 껐을 때 푸시 반복도 멈춘다. */
  const ack = useCallback(() => {
    const l = loadLink();
    if (l) call(`/api/rides/${l.id}/ack`, 'POST').catch(() => {});
  }, []);

  // 앱이 열차를 새로 찾거나 사용자가 바꾸면 서버도 같은 열차를 따라가게 한다.
  const trainNo = tracker?.trainNo;
  const startedAt = tracker?.trip.startedAt;
  const leg = tracker?.leg;
  const mode = tracker?.mode;
  const placedAt = tracker?.placedAt;
  useEffect(() => {
    const t = latest.current;
    if (!link || !t) return;
    call(`/api/rides/${link.id}`, 'PUT', snapshot(t)).then((res) => {
      if (res.status !== 404) return;
      setLink(null); // 서버에서 이미 끝난 알람
      setState('error');
    }, () => {});
  }, [link, trainNo, startedAt, leg, mode, placedAt, setLink]);

  return { state, connect, disconnect, ack };
}
