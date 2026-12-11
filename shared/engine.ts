import { LOOP_TERMINAL } from './lines.ts';
import { updnOf, type Updn } from './network.ts';
import type { Leg } from './route.ts';

export interface Train {
  trainNo: string;
  line: string;
  /** 지금 있는 역 ID */
  station: string;
  updn: Updn;
  /** 0 진입, 1 도착, 2 출발, 3 전역출발 */
  status: number;
  receivedAt: number;
  /** 종착역 ID */
  terminal: string;
  express: boolean;
}

export interface Trip {
  legs: Leg[];
  /** 첫 구간에서 waiting: 곧 탈 예정, onboard: 이미 탑승 */
  mode: 'waiting' | 'onboard';
  startedAt: number;
  /** 내리는 역(환승역 포함) 몇 역 전에 깨울지 */
  lead: number;
}

export interface Tracker {
  trip: Trip;
  /** 지금 타고 있거나 기다리는 구간 */
  leg: number;
  mode: Trip['mode'];
  trainNo: string | null;
  /** 구간 출발역 기준 진행도(역 단위). 0 = 출발역, 음수 = 아직 출발역에 오지 않음. null = 열차를 못 찾음 */
  progress: number | null;
  at: number;
  source: 'live' | 'estimated' | 'searching';
  /** 사용자가 "지금 여기예요"라고 위치를 정해 준 시각 */
  placedAt?: number;
}

export type Stage = 'none' | 'soft' | 'strong' | 'arrive';
export const RANK: Record<Stage, number> = { none: 0, soft: 1, strong: 2, arrive: 3 };

/** 서울시 realtimePosition 응답 → Train */
export function parseTrains(rows: Record<string, string>[]): Train[] {
  const out: Train[] = [];
  for (const r of rows) {
    const receivedAt = Date.parse(`${r.recptnDt?.replace(' ', 'T')}+09:00`);
    if (!/^\d{10}$/.test(r.statnId ?? '') || !r.trainNo || Number.isNaN(receivedAt)) continue;
    out.push({
      trainNo: r.trainNo,
      line: r.subwayId,
      station: r.statnId,
      updn: updnOf(r.updnLine),
      status: Number(r.trainSttus),
      receivedAt,
      terminal: r.statnTid ?? '',
      express: r.directAt !== undefined && r.directAt !== '0',
    });
  }
  return out;
}

export const legOf = (s: Tracker) => s.trip.legs[s.leg];
export const lastLeg = (s: Tracker) => s.leg >= s.trip.legs.length - 1;
export const lenOf = (leg: Leg) => leg.path.length - 1;
export const avgSec = (leg: Leg) => leg.times.reduce((a, b) => a + b, 0) / leg.times.length;
export const nameAt = (leg: Leg, i: number) => leg.names[Math.max(0, Math.min(lenOf(leg), i))];

const segSec = (leg: Leg, i: number) => (i < 0 ? avgSec(leg) : leg.times[Math.min(i, leg.times.length - 1)]);

/** p에서 dt초 동안 간 뒤의 진행도. 구간마다 배운 시간을 쓴다. */
export function move(leg: Leg, p: number, dt: number): number {
  let left = Math.max(0, dt);
  for (let guard = 0; left > 0 && guard < 1000; guard++) {
    const i = Math.floor(p);
    const t = segSec(leg, i);
    const room = (i + 1 - p) * t;
    if (left < room) return p + left / t;
    left -= room;
    p = i + 1;
  }
  return p;
}

/** p에서 구간 끝까지 남은 시간(초) */
export function secondsLeft(leg: Leg, p: number): number {
  let s = 0;
  for (let i = Math.floor(p); i < lenOf(leg); i++) s += segSec(leg, i) * (Math.min(i + 1, lenOf(leg)) - Math.max(i, p));
  return Math.max(0, s);
}

const STATUS_OFFSET: Record<number, number> = { 0: -0.1, 1: 0, 2: 0.25, 3: -0.75 };

function basePos(train: Train, leg: Leg): number | null {
  const i = leg.path.indexOf(train.station);
  if (i >= 0) return i;
  const d = leg.before[train.station];
  return d ? -d : null;
}

/** 수신 이후 흐른 시간만큼 열차가 더 갔다고 보고 보정한다(서울시 API 권고). */
function rawProgress(train: Train, leg: Leg, now: number): number | null {
  const base = basePos(train, leg);
  if (base === null) return null;
  return move(leg, base + (STATUS_OFFSET[train.status] ?? 0), (now - train.receivedAt) / 1000);
}

/** 이 열차가 종착하기 전에 내리는 역까지 가는가 */
function reaches(train: Train, leg: Leg): boolean {
  const t = train.terminal;
  if (!/^\d{10}$/.test(t) || !t.startsWith(leg.line)) return true; // 종착역을 알 수 없음
  if (leg.line === '1002' && t === LOOP_TERMINAL) return true; // 2호선 순환
  const i = leg.path.indexOf(t);
  if (i >= 0) return i === lenOf(leg);
  return leg.beyond.includes(t); // 앞쪽에서 끝나거나 다른 지선으로 가는 열차는 제외
}

export interface Candidate { train: Train; progress: number }

const onLeg = (t: Train, leg: Leg) => t.line === leg.line && t.updn === leg.updn;

/** 탔을 가능성이 있는 열차. 앞에 있는 열차부터 정렬한다. */
export function candidates(trains: Train[], s: Tracker, now: number): Candidate[] {
  const leg = legOf(s);
  return trains
    .filter((t) => onLeg(t, leg) && reaches(t, leg))
    .map((train) => ({ train, progress: rawProgress(train, leg, now) }))
    .filter((c): c is Candidate => c.progress !== null && c.progress > -14 && c.progress <= 3 && c.progress < lenOf(leg))
    .sort((a, b) => b.progress - a.progress);
}

/** 기다리는 중이면 다음에 들어올 열차, 이미 탔으면 출발역을 막 지난 열차를 고른다. 급행은 서지 않는 역이 있어 직접 고르게 한다. */
export function autoPick(cands: Candidate[], mode: Trip['mode']): Candidate | null {
  const normal = cands.filter((c) => !c.train.express);
  if (mode === 'waiting') return normal.find((c) => c.progress <= 0.15) ?? null;
  return [...normal].reverse().find((c) => c.progress >= -0.3) ?? null;
}

export const start = (trip: Trip): Tracker =>
  trip.mode === 'onboard'
    ? { trip, leg: 0, mode: 'onboard', trainNo: null, progress: 0, at: trip.startedAt, source: 'estimated' }
    : { trip, leg: 0, mode: 'waiting', trainNo: null, progress: null, at: trip.startedAt, source: 'searching' };

/** 다음 구간(환승)으로 넘어가 새 열차를 기다린다. */
export const nextLeg = (s: Tracker, now: number): Tracker =>
  lastLeg(s) ? s : { ...s, leg: s.leg + 1, mode: 'waiting', trainNo: null, progress: null, at: now, source: 'searching' };

/** 마지막으로 확인한 위치에서 시간만큼 전진한 현재 진행도 */
export const progressNow = (s: Tracker, now: number) =>
  s.progress === null ? null : move(legOf(s), s.progress, (now - s.at) / 1000);

export function select(s: Tracker, c: Candidate, now: number): Tracker {
  return { ...s, trainNo: c.train.trainNo, progress: c.progress, at: now, source: 'live' };
}

/** 진행도 p 근처(within 역 이내)에 있는 일반 열차 중 가장 가까운 것 */
export function nearTrain(trains: Train[], leg: Leg, p: number, now: number, within = 0.8): Candidate | null {
  return trains
    .filter((t) => onLeg(t, leg) && !t.express && reaches(t, leg))
    .map((train) => ({ train, progress: rawProgress(train, leg, now) }))
    .filter((c): c is Candidate => c.progress !== null && Math.abs(c.progress - p) <= within)
    .sort((a, b) => Math.abs(a.progress - p) - Math.abs(b.progress - p))[0] ?? null;
}

/**
 * 사용자가 알려 준 위치(legIndex 구간의 index번째 역)로 옮긴다. 이미 탄 것으로 보고,
 * 그 역 근처에 있는 열차를 다시 찾아 따라간다. 못 찾으면 그 역에서부터 시간으로 추정한다.
 */
export function placeAt(s: Tracker, legIndex: number, index: number, trains: Train[] | null, now: number): Tracker {
  const leg = s.trip.legs[legIndex];
  if (!leg) return s;
  const p = Math.max(0, Math.min(lenOf(leg), index));
  const base: Tracker = { ...s, leg: legIndex, mode: 'onboard', trainNo: null, progress: p, at: now, source: 'estimated', placedAt: now };
  const near = trains && nearTrain(trains, leg, p, now);
  // 늦게 깨우는 것보다 일찍 깨우는 편이 안전하니 둘 중 앞선 위치를 쓴다.
  return near ? { ...select(base, near, now), progress: Math.max(p, near.progress) } : base;
}

/** 새 열차 목록을 반영한다. 조회에 실패하면 trains = null. */
export function update(s: Tracker, trains: Train[] | null, now: number): Tracker {
  const leg = legOf(s);
  if (trains && s.trainNo === null) {
    // 사용자가 위치를 정해 줬으면 그 근처 열차, 아니면 기다리는/막 탄 열차
    const exp = s.placedAt && s.mode === 'onboard' ? progressNow(s, now) : null;
    const picked = exp !== null ? nearTrain(trains, leg, exp, now) : autoPick(candidates(trains, s, now), s.mode);
    if (picked) return select(s, picked, now);
  }
  const expected = progressNow(s, now);
  if (!trains || expected === null) return { ...s, source: s.progress === null ? 'searching' : 'estimated' };
  if (s.trainNo === null) return { ...s, source: 'estimated' };

  const all = trains
    .filter((t) => onLeg(t, leg))
    .map((train) => ({ train, progress: rawProgress(train, leg, now) }))
    .filter((c): c is Candidate => c.progress !== null);
  const gap = (c: Candidate) => Math.abs(c.progress - expected);
  const same = all.find((c) => c.train.trainNo === s.trainNo);
  // 2호선은 운행 중 열차번호 앞자리가 바뀔 수 있어, 사라지면 뒤 3자리와 위치로 다시 찾는다.
  const renamed = all.find((c) => c.train.trainNo.slice(-3) === s.trainNo!.slice(-3) && gap(c) <= 3);
  const nearest = all.filter((c) => gap(c) <= 1).sort((a, b) => gap(a) - gap(b))[0];
  const found = same ?? renamed ?? nearest;
  // 못 찾으면 계속 전진한다고 가정한다. 늦게 깨우는 것보다 일찍 깨우는 편이 안전하다.
  if (!found) return { ...s, source: 'estimated' };

  const stale = now - found.train.receivedAt > avgSec(leg) * 2000;
  return { ...select(s, found, now), source: stale ? 'estimated' : 'live' };
}

/** slack만큼 내리는 역에 더 가깝다고 보고 판단한다(알람이 오락가락하지 않게 하는 여유). */
export function stageOf(s: Tracker, now: number, slack = 0): Stage {
  const p = progressNow(s, now);
  if (p === null || p < 0.1) return 'none';
  const left = lenOf(legOf(s)) - p - slack;
  if (left <= 0.15) return 'arrive';
  if (left <= s.trip.lead) return 'strong';
  if (left <= s.trip.lead + 1) return 'soft';
  return 'none';
}

/** 환승역을 지나 열차가 떠났으면 다음 구간으로 넘어간다. */
export function settle(s: Tracker, now: number): Tracker {
  const p = progressNow(s, now);
  return !lastLeg(s) && p !== null && p > lenOf(legOf(s)) + 0.6 ? nextLeg(s, now) : s;
}
