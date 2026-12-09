import { candidates, secondsLeft, start, type Train } from './engine.ts';
import type { Leg } from './route.ts';

/** 환승역에서 다른 노선 승강장까지 걷는 시간(초). 기다리는 시간은 실시간 열차로 따로 계산한다. */
export const WALK_SEC = 180;
/** 다가오는 열차를 못 찾았을 때 기다린다고 보는 시간(초) */
export const UNKNOWN_WAIT_SEC = 240;

export interface LegTime {
  /** 출발역에서 열차가 떠나는 시각(ms) */
  board: number;
  /** 내리는 역 도착 시각(ms) */
  arrive: number;
  trainNo: string | null;
  /** 실제 열차 위치로 계산했는가 */
  live: boolean;
}

export interface Plan { legs: LegTime[]; arrive: number; live: boolean }

/** 이 구간 출발역에 readyAt 이후 처음 들어오는 열차와 그 시각. 지금 위치에서 배운 구간 시간으로 계산한다. */
export function nextTrain(leg: Leg, trains: Train[], now: number, readyAt = now): { at: number; trainNo: string } | null {
  const tracker = start({ legs: [leg], mode: 'waiting', startedAt: now, lead: 1 });
  const toEnd = secondsLeft(leg, 0);
  let best: { at: number; trainNo: string } | null = null;
  for (const c of candidates(trains, tracker, now)) {
    if (c.train.express || c.progress > 0.15) continue;
    const at = now + (secondsLeft(leg, c.progress) - toEnd) * 1000;
    if (at >= readyAt - 15_000 && (!best || at < best.at)) best = { at, trainNo: c.train.trainNo };
  }
  return best;
}

/**
 * 구간들을 차례로 탈 때 각 구간의 탑승·도착 시각.
 * readyAt: 첫 구간 출발역에 설 수 있는 시각. 노선별 열차가 없으면 평균 대기 시간으로 추정한다.
 */
export function planTimes(legs: Leg[], trainsByLine: Map<string, Train[]>, now: number, readyAt = now): Plan {
  const out: LegTime[] = [];
  let ready = readyAt;
  for (const leg of legs) {
    const trains = trainsByLine.get(leg.line);
    const next = trains ? nextTrain(leg, trains, now, ready) : null;
    const board = next?.at ?? ready + UNKNOWN_WAIT_SEC * 1000;
    const arrive = board + secondsLeft(leg, 0) * 1000;
    out.push({ board, arrive, trainNo: next?.trainNo ?? null, live: !!next });
    ready = arrive + WALK_SEC * 1000;
  }
  return { legs: out, arrive: out[out.length - 1]?.arrive ?? now, live: out.every((l) => l.live) };
}

export const clock = (ms: number) => new Date(ms).toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Seoul' });
