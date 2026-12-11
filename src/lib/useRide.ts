import { useCallback, useEffect, useRef, useState } from 'react';
import { avgSec, candidates, lastLeg, legOf, lenOf, nextLeg, placeAt, progressNow, RANK, secondsLeft, select, settle, stageOf, start, update, type Candidate, type Tracker, type Train, type Trip } from '../../shared/engine.ts';
import * as alarm from './alarm';
import { API } from './network';
import { usePush } from './push';

const KEY = 'ride';

interface Feed { simulated: boolean; line: string; trains: Train[] }

async function fetchFeed(line: string): Promise<Feed | null> {
  try {
    const res = await fetch(`${API}/api/positions?line=${line}`, { signal: AbortSignal.timeout(8000) });
    return res.ok ? { ...(await res.json()), line } : null;
  } catch {
    return null;
  }
}

function restore(): Tracker | null {
  try {
    const t = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Tracker | null;
    if (!t || !Array.isArray(t.trip?.legs) || !legOf(t) || Date.now() - t.trip.startedAt > 3 * 3600_000) return null;
    // 도착하고 한참(10역) 지나서 다시 열면 지난 알람을 울리지 않는다.
    return lastLeg(t) && (progressNow(t, Date.now()) ?? 0) > lenOf(legOf(t)) + 10 ? null : t;
  } catch {
    return null;
  }
}

export function useRide() {
  const [tracker, setTracker] = useState<Tracker | null>(restore);
  const [feed, setFeed] = useState<Feed | null>(null);
  const [now, setNow] = useState(Date.now);
  const [ringing, setRinging] = useState<'strong' | 'arrive' | null>(null);
  const acked = useRef(0);
  const ringingLeg = useRef(0);
  const active = tracker !== null;
  const push = usePush(tracker);
  const wantPush = useRef(false);

  const leg = tracker && legOf(tracker);
  const line = leg?.line;
  const sec = leg ? avgSec(leg) : 120;
  const progress = tracker && progressNow(tracker, now);
  /** 이번 구간에서 남은 역 수와 시간(초) */
  const left = leg && progress !== null ? lenOf(leg) - progress! : null;
  const leftSec = leg && progress !== null ? secondsLeft(leg, progress!) : null;

  useEffect(() => {
    if (tracker) localStorage.setItem(KEY, JSON.stringify(tracker));
    else localStorage.removeItem(KEY);
  }, [tracker]);

  // 시작할 때 푸시를 켰으면 서버에 맡긴다.
  useEffect(() => {
    if (active && wantPush.current) { wantPush.current = false; push.connect(); }
  }, [active, push.connect]);

  // 1초마다 현재 위치 갱신, 화면 켜짐 유지
  useEffect(() => {
    if (!active) return;
    alarm.keepAwake(true);
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(id); alarm.keepAwake(false); };
  }, [active]);

  // 실시간 열차 조회. 목적지가 가까워지면 더 자주 확인한다.
  const near = left === null || left < 4;
  useEffect(() => {
    if (!line) return;
    let dead = false;
    let id: ReturnType<typeof setTimeout>;
    const poll = async () => {
      const f = await fetchFeed(line);
      if (dead) return;
      if (f) setFeed(f);
      setNow(Date.now());
      setTracker((s) => s && (legOf(s).line === line ? settle(update(s, f?.trains ?? null, Date.now()), Date.now()) : s));
      id = setTimeout(poll, Math.max(2000, sec * 1000 * (near ? 1 / 6 : 1 / 2)));
    };
    const wake = () => { if (!document.hidden) { clearTimeout(id); poll(); } };
    poll();
    document.addEventListener('visibilitychange', wake);
    return () => { dead = true; clearTimeout(id); document.removeEventListener('visibilitychange', wake); };
  }, [line, near, sec, tracker?.trip.startedAt, tracker?.leg]);

  // 시간으로 추정할 때도 환승역을 지나면 다음 구간으로 넘어간다.
  useEffect(() => {
    if (tracker && settle(tracker, now) !== tracker) setTracker((s) => s && settle(s, Date.now()));
  }, [tracker, now]);

  // 알람
  useEffect(() => {
    if (!tracker) return;
    const stage = stageOf(tracker, now);
    // 실시간 보정으로 위치가 반 역 이상 되돌아가면 알람을 거두고 다시 대기한다.
    const floor = RANK[stageOf(tracker, now, 0.5)];
    if (floor < acked.current) acked.current = floor;
    // 환승역 도착 알람은 다음 구간으로 넘어가도 사용자가 끌 때까지 울린다.
    if (ringing && floor < RANK[ringing] && !(ringing === 'arrive' && ringingLeg.current !== tracker.leg)) { alarm.stop(); setRinging(null); return; }
    if (RANK[stage] <= acked.current) return;
    acked.current = RANK[stage];
    if (stage === 'soft') {
      alarm.ring('soft');
      setTimeout(() => acked.current === RANK.soft && alarm.stop(), 4000);
    } else if (stage !== 'none') {
      alarm.ring('strong');
      ringingLeg.current = tracker.leg;
      setRinging(stage);
    }
  }, [tracker, now, ringing]);

  const begin = useCallback((trip: Trip, withPush: boolean) => {
    alarm.unlock();
    wantPush.current = withPush;
    acked.current = 0;
    setNow(Date.now());
    setTracker(start(trip));
  }, []);
  const finish = useCallback(() => {
    alarm.stop();
    setRinging(null);
    setTracker(null);
    push.disconnect();
  }, [push.disconnect]);
  const dismiss = useCallback(() => {
    alarm.stop();
    setRinging(null);
    if (ringing !== 'arrive') return push.ack();
    if (tracker && !lastLeg(tracker)) {
      // 환승역: 다음 열차를 찾기 시작한다.
      acked.current = 0;
      push.ack();
      return setTracker((s) => s && (s.leg === ringingLeg.current ? nextLeg(s, Date.now()) : s));
    }
    setTracker(null);
    push.disconnect();
  }, [ringing, tracker, push.ack, push.disconnect]);
  const choose = useCallback((c: Candidate) => {
    acked.current = 0;
    setTracker((s) => s && select(s, c, Date.now()));
  }, []);
  const boarded = useCallback(() => {
    setTracker((s) => s && { ...s, mode: 'onboard', trainNo: null, progress: 0, at: Date.now(), source: 'estimated' });
  }, []);

  /** 사용자가 알려 준 위치(legIndex 구간의 index번째 역)로 옮긴다. */
  const place = useCallback((legIndex: number, index: number) => {
    acked.current = 0;
    setTracker((s) => {
      if (!s) return s;
      const trains = feed && feed.line === s.trip.legs[legIndex]?.line ? feed.trains : null;
      return placeAt(s, legIndex, index, trains, Date.now());
    });
  }, [feed]);

  const options = tracker && feed && feed.line === line ? candidates(feed.trains, tracker, now) : [];
  return { tracker, leg, progress, left, leftSec, ringingLeg: ringing ? ringingLeg.current : null, ringing, simulated: feed?.simulated ?? false, options, push, begin, finish, dismiss, choose, boarded, place };
}
