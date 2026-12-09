import { isLoopMain, LINES } from './lines.ts';
import { lineAverages, segmentSeconds, TRANSFER_SEC, type Network, type Station, type Updn } from './network.ts';

/** 한 열차로 가는 구간. 같은 노선·같은 방향으로 이어진 역들. */
export interface Leg {
  line: string;
  updn: Updn;
  /** 타는 역부터 내리는 역까지의 역 ID */
  path: string[];
  names: string[];
  /** 구간별 예상 시간(초). times[i] = path[i] → path[i+1] */
  times: number[];
  /** 타는 역으로 오고 있는 앞쪽 역들과 타는 역까지 남은 역 수 */
  before: Record<string, number>;
  /** 내리는 역 너머로 이어지는 역들. 열차 종착역이 여기 있으면 목적지까지 간다. */
  beyond: string[];
}

export interface Route { legs: Leg[]; seconds: number; transfers: number }
/** fast: 가장 빠른 길, few: 덜 갈아타는 길 */
export type RouteMode = 'fast' | 'few';

const FEW_PENALTY = 1800;
const BEFORE_MAX = 14;

type Node = `${string}|${Updn}`;
const node = (id: string, u: Updn): Node => `${id}|${u}`;
const parse = (n: Node): [string, Updn] => [n.slice(0, -2), Number(n.slice(-1)) as Updn];

/** 같은 노선을 계속 타지만 열차를 바꿔야 하는 곳(2호선 본선 ↔ 지선) */
const changesTrain = (net: Network, a: string, b: string) =>
  net.stations[a]?.line === '1002' && isLoopMain(a) !== isLoopMain(b);

/** 이름만 같고 서로 먼 역. 노선 이름을 붙여 구분한다. */
const SAME_NAME_ONLY = new Set(['양평']);

/**
 * 사용자가 고르는 역 이름. 표기만 다른 같은 역은 하나로 모은다.
 * '서울'·'서울역' → '서울역', '올림픽공원(한국체대)' → '올림픽공원'. '신촌(경의중앙선)'처럼 노선을 밝힌 이름은 그대로 둔다.
 */
export function stationKey(s: Station): string {
  let k = s.name.trim();
  if (!/선\)$/.test(k)) k = k.replace(/\(.*\)$/, '');
  k = k.replace(/역$/, '');
  if (k === '서울') return '서울역';
  return SAME_NAME_ONLY.has(k) ? `${k}(${LINES[s.line]?.name ?? s.line})` : k;
}

/** 역 이름 → 역 ID들(노선마다 하나). 같은 이름끼리 갈아탈 수 있다. */
export function namesOf(net: Network): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const s of Object.values(net.stations)) {
    const k = stationKey(s);
    map.set(k, [...(map.get(k) ?? []), s.id]);
  }
  return map;
}

/**
 * 역마다 갈아탈 수 있는 다른 노선의 역.
 * 실시간 API의 환승 묶음(statnList)은 빠지거나 엉뚱한 역이 섞여 있어(예: 소사-일산) 쓰지 않고 이름으로 판단한다.
 */
function transferMap(net: Network, byName: Map<string, string[]>): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const s of Object.values(net.stations)) {
    const list = (byName.get(stationKey(s)) ?? []).filter((x) => x !== s.id);
    if (list.length) map.set(s.id, list);
  }
  return map;
}

class Heap {
  #a: [number, Node][] = [];
  get size() { return this.#a.length; }
  push(item: [number, Node]) {
    const a = this.#a;
    a.push(item);
    for (let i = a.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop(): [number, Node] {
    const a = this.#a;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

interface Ctx { net: Network; links: Map<string, string[]>; avg: Map<string, number>; mode: RouteMode }

/** 시작 노드들에서 target 이름의 역까지 가장 싼 길. 노드 목록을 돌려준다. */
function search(ctx: Ctx, starts: Map<Node, number>, targets: Set<string>): Node[] | null {
  const { net, links, avg, mode } = ctx;
  const penalty = mode === 'few' ? FEW_PENALTY : 0;
  const dist = new Map<Node, number>();
  const prev = new Map<Node, Node>();
  const heap = new Heap();
  for (const [n, c] of starts) { dist.set(n, c); heap.push([c, n]); }
  while (heap.size) {
    const [d, n] = heap.pop();
    if (d > (dist.get(n) ?? Infinity)) continue;
    const [id, u] = parse(n);
    if (targets.has(id)) {
      const path = [n];
      for (let p = prev.get(n); p; p = prev.get(p)) path.unshift(p);
      return path;
    }
    const relax = (m: Node, cost: number) => {
      if (d + cost < (dist.get(m) ?? Infinity)) { dist.set(m, d + cost); prev.set(m, n); heap.push([d + cost, m]); }
    };
    for (const b of net.next[u][id] ?? []) {
      relax(node(b, u), segmentSeconds(net, id, b, avg) + (changesTrain(net, id, b) ? TRANSFER_SEC + penalty : 0));
    }
    relax(node(id, (1 - u) as Updn), TRANSFER_SEC + penalty); // 반대 방향으로 갈아타기
    for (const x of links.get(id) ?? []) for (const v of [0, 1] as Updn[]) relax(node(x, v), TRANSFER_SEC + penalty);
  }
  return null;
}

function bfs(net: Network, from: string, u: Updn, limit: number, skip: Set<string>): Map<string, number> {
  const seen = new Map<string, number>();
  let frontier = [from];
  for (let d = 1; d <= limit && frontier.length; d++) {
    const nextFrontier: string[] = [];
    for (const id of frontier) {
      for (const b of net.next[u][id] ?? []) {
        if (skip.has(b) || seen.has(b) || changesTrain(net, id, b)) continue;
        seen.set(b, d);
        nextFrontier.push(b);
      }
    }
    frontier = nextFrontier;
  }
  return seen;
}

/** 역 ID 목록으로 구간을 만든다. 시간은 지금 노선도가 배운 값을 쓴다. */
export function makeLeg(net: Network, updn: Updn, path: string[], avg = lineAverages(net)): Leg {
  const inPath = new Set(path);
  const before = bfs(net, path[0], (1 - updn) as Updn, BEFORE_MAX, inPath);
  const beyond = bfs(net, path[path.length - 1], updn, 500, new Set([...inPath, ...before.keys()]));
  return {
    line: net.stations[path[0]].line,
    updn,
    path,
    names: path.map((id) => net.stations[id]?.name ?? ''),
    times: path.slice(1).map((b, i) => Math.round(segmentSeconds(net, path[i], b, avg))),
    before: Object.fromEntries(before),
    beyond: [...beyond.keys()],
  };
}

/** 노드 경로 → 열차별 구간. 노선·방향이 바뀌거나 열차를 바꿔야 하면 나눈다. */
function toLegs(net: Network, nodes: Node[], avg: Map<string, number>): Leg[] {
  const raw: { u: Updn; path: string[] }[] = [];
  let cur: { u: Updn; path: string[] } | null = null;
  for (let i = 1; i < nodes.length; i++) {
    const [a, ua] = parse(nodes[i - 1]);
    const [b, ub] = parse(nodes[i]);
    const ride = ua === ub && (net.next[ua][a] ?? []).includes(b) && net.stations[a]?.line === net.stations[b]?.line;
    if (!ride) { cur = null; continue; }
    if (cur && cur.path[cur.path.length - 1] === a && !changesTrain(net, a, b)) cur.path.push(b);
    else raw.push(cur = { u: ua, path: [a, b] });
  }
  return raw.map((l) => makeLeg(net, l.u, l.path, avg));
}

/** 출발역에서 경유역을 차례로 거쳐 도착역까지 가는 길. 역은 이름으로 받는다. */
export function findRoute(net: Network, from: string, to: string, via: string[] = [], mode: RouteMode = 'fast'): Route | null {
  const byName = namesOf(net);
  const ctx: Ctx = { net, links: transferMap(net, byName), avg: lineAverages(net), mode };
  const stops = [from, ...via, to];
  if (stops.some((s) => !byName.has(s)) || stops.some((s, i) => i > 0 && s === stops[i - 1])) return null;

  let nodes: Node[] = [];
  for (let i = 1; i < stops.length; i++) {
    const starts = new Map<Node, number>();
    const last = nodes[nodes.length - 1];
    for (const id of byName.get(stops[i - 1])!) {
      for (const u of [0, 1] as Updn[]) {
        const n = node(id, u);
        // 경유역에서는 타고 온 열차를 그대로 타면 비용이 없다.
        starts.set(n, !last || n === last ? 0 : TRANSFER_SEC);
      }
    }
    const part = search(ctx, starts, new Set(byName.get(stops[i])!));
    if (!part) return null;
    nodes = nodes.length ? [...nodes, ...part.slice(part[0] === last ? 1 : 0)] : part;
  }

  const legs = toLegs(net, nodes, ctx.avg);
  if (!legs.length) return null;
  const ride = legs.reduce((s, l) => s + l.times.reduce((a, b) => a + b, 0), 0);
  return { legs, seconds: ride + (legs.length - 1) * TRANSFER_SEC, transfers: legs.length - 1 };
}
