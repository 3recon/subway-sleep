import { randomUUID } from 'node:crypto';
import { avgSec, lastLeg, legOf, lenOf, nameAt, progressNow, RANK, settle, stageOf, update, type Stage, type Tracker, type Train } from '../shared/engine.ts';
import type { Network, Updn } from '../shared/network.ts';
import { makeLeg, type Leg } from '../shared/route.ts';

/** 단계별 푸시 횟수. 사용자가 알람을 끄면 바로 멈춘다. */
const REPEAT: Record<Stage, number> = { none: 0, soft: 1, strong: 4, arrive: 4 };
const STAGES: Stage[] = ['none', 'soft', 'strong', 'arrive'];
const MAX_AGE = 3 * 3600_000;

export interface Ride {
  id: string;
  anonKey: string;
  tracker: Tracker;
  createdAt: number;
  /** 지금까지 도달한 알람 단계와, 사용자가 끈 단계 */
  rank: number;
  acked: number;
  sent: number;
  tries: number;
  lastTryAt: number;
}

interface Deps {
  getTrains: (line: string) => Promise<Train[]>;
  push: (anonKey: string, station: string) => Promise<void>;
  onChange?: (rides: Ride[]) => void;
}

/** 앱이 보낸 구간(노선·방향·역 목록)을 서버 노선도로 확인하고 다시 만든다. */
function parseLeg(raw: any, net: Network): Leg | null {
  const path = raw?.path;
  if (![0, 1].includes(raw?.updn) || !Array.isArray(path) || path.length < 2 || path.length > 200) return null;
  const u = raw.updn as Updn;
  const line = net.stations[path[0]]?.line;
  for (let i = 0; i < path.length; i++) {
    if (typeof path[i] !== 'string' || net.stations[path[i]]?.line !== line) return null;
    if (i && !(net.next[u][path[i - 1]] ?? []).includes(path[i])) return null;
  }
  return makeLeg(net, u, path);
}

/** 요청 본문 → Tracker. 형식이 틀리면 null. */
export function parseTracker(body: any, now: number, net: Network): Tracker | null {
  const t = body?.trip;
  if (!t || !Array.isArray(t.legs) || t.legs.length < 1 || t.legs.length > 8) return null;
  if (!['waiting', 'onboard'].includes(t.mode) || ![1, 2, 3].includes(t.lead)) return null;
  const legs = t.legs.map((l: unknown) => parseLeg(l, net));
  if (legs.some((l: Leg | null) => !l)) return null;
  const leg = body.leg ?? 0;
  const mode = body.mode ?? t.mode;
  if (!Number.isInteger(leg) || leg < 0 || leg >= legs.length || !['waiting', 'onboard'].includes(mode)) return null;
  const trainNo = body.trainNo ?? null;
  const progress = body.progress ?? null;
  if (trainNo !== null && (typeof trainNo !== 'string' || !/^\w{1,10}$/.test(trainNo) || progress === null)) return null;
  if (progress !== null && (!Number.isFinite(progress) || Math.abs(progress) > 300)) return null;
  return {
    trip: { legs, mode: t.mode, lead: t.lead, startedAt: now }, leg, mode, trainNo, progress, at: now,
    source: progress === null ? 'searching' : trainNo ? 'live' : 'estimated',
    ...(body.placed === true && progress !== null ? { placedAt: now } : {}),
  };
}

export class Rides {
  #rides = new Map<string, Ride>();
  #nextPoll = 0;
  #ticking = false;
  #deps: Deps;

  constructor(deps: Deps, saved: Ride[] = []) {
    this.#deps = deps;
    for (const r of saved) this.#rides.set(r.id, r);
  }

  get size() { return this.#rides.size; }
  get(id: string) { return this.#rides.get(id); }

  add(anonKey: string, tracker: Tracker, now: number): Ride {
    // 한 사람은 알람 하나만 쓴다.
    for (const r of this.#rides.values()) if (r.anonKey === anonKey) this.#rides.delete(r.id);
    const ride: Ride = { id: randomUUID(), anonKey, tracker, createdAt: now, rank: 0, acked: 0, sent: 0, tries: 0, lastTryAt: 0 };
    this.#rides.set(ride.id, ride);
    this.#nextPoll = 0;
    this.#changed();
    return ride;
  }

  /** 앱에서 열차를 바꾸거나 새로 찾았을 때 */
  replace(id: string, tracker: Tracker): boolean {
    const ride = this.#rides.get(id);
    if (!ride) return false;
    ride.tracker = tracker;
    this.#nextPoll = 0;
    this.#changed();
    return true;
  }

  ack(id: string): boolean {
    const ride = this.#rides.get(id);
    if (!ride) return false;
    // 앱이 서버보다 몇 초 먼저 울렸어도, 방금 끈 1역 전 알람을 또 보내지 않는다.
    ride.acked = Math.max(ride.rank, RANK.strong);
    this.#changed();
    return true;
  }

  remove(id: string) {
    if (this.#rides.delete(id)) this.#changed();
  }

  async tick(now: number) {
    if (this.#ticking || this.#rides.size === 0) return;
    this.#ticking = true;
    try {
      if (now >= this.#nextPoll) {
        const list = [...this.#rides.values()];
        const lines = [...new Set(list.map((r) => legOf(r.tracker).line))];
        const feeds = new Map(await Promise.all(lines.map(async (l) =>
          [l, await this.#deps.getTrains(l).catch((e) => { console.error('[추적]', e.message); return null; })] as const)));
        let wait = Infinity;
        for (const r of list) {
          r.tracker = settle(update(r.tracker, feeds.get(legOf(r.tracker).line) ?? null, now), now);
          const leg = legOf(r.tracker);
          const p = progressNow(r.tracker, now);
          // 하루 호출 한도를 아끼려고 내릴 역이 멀면 드물게 확인한다.
          const near = p === null || lenOf(leg) - p < 4;
          wait = Math.min(wait, avgSec(leg) * 1000 * (near ? 1 / 6 : 1 / 2));
        }
        this.#nextPoll = now + wait;
      }
      const results = await Promise.all([...this.#rides.values()].map((r) => this.#advance(r, now)));
      if (results.some(Boolean)) this.#changed();
    } finally {
      this.#ticking = false;
    }
  }

  /** 알람 단계를 갱신하고 필요하면 푸시를 보낸다. 저장할 변화가 있으면 true. */
  async #advance(r: Ride, now: number): Promise<boolean> {
    const before = r.rank;
    const leg = legOf(r.tracker);
    const p = progressNow(r.tracker, now);
    const end = lenOf(leg);
    if (now - r.createdAt > MAX_AGE || (lastLeg(r.tracker) && p !== null && p > end + 2)) return this.#rides.delete(r.id);

    const rank = RANK[stageOf(r.tracker, now)];
    // 실시간 보정으로 반 역 이상 되돌아가거나 다음 구간으로 넘어가면 다시 대기한다.
    const floor = RANK[stageOf(r.tracker, now, 0.5)];
    r.acked = Math.min(r.acked, floor);
    const next = Math.max(rank, Math.min(r.rank, floor));
    if (next !== r.rank) Object.assign(r, { rank: next, sent: 0, tries: 0, lastTryAt: 0 });

    const limit = REPEAT[STAGES[r.rank]];
    const gap = Math.min(20_000, (avgSec(leg) * 1000) / 3); // 토스 한도(사용자당 분당 10회) 안쪽
    if (r.rank <= r.acked || r.sent >= limit || r.tries >= limit * 2 || now - r.lastTryAt < gap) return before !== r.rank;

    r.tries++;
    r.lastTryAt = now;
    try {
      await this.#deps.push(r.anonKey, nameAt(leg, end));
      r.sent++;
    } catch (e) {
      console.error('[푸시]', (e as Error).message);
    }
    return true;
  }

  #changed() { this.#deps.onChange?.([...this.#rides.values()]); }
}
