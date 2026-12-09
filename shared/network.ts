import { LINES } from './lines.ts';

/** 0 = 상행·내선, 1 = 하행·외선 (서울시 API의 updnLine) */
export type Updn = 0 | 1;

export interface Station { id: string; name: string; line: string }

/** 실시간 API로 모은 노선도. 역 ID는 서울시 API의 statnId(노선마다 다름). */
export interface Network {
  stations: Record<string, Station>;
  /** 방향별 다음 역 */
  next: [Record<string, string[]>, Record<string, string[]>];
  /** 역 ID → 환승 묶음 키. 같은 키끼리 갈아탈 수 있다. */
  groups: Record<string, string>;
  /** 실제 열차 움직임에서 잰 구간 시간(초). 키는 `${앞역}>${뒷역}` */
  seconds: Record<string, number>;
  /** 구간마다 최근에 잰 값들. seconds는 이 값들의 중앙값이다. */
  samples: Record<string, number[]>;
  /** 서울시 실시간 예측 도착 시간(barvlDt)에서 구한 구간 시간(초). 잰 값이 없을 때 쓴다. */
  predicted: Record<string, number>;
  /** 열차 위치 정보의 상·하행 번호가 노선도와 반대인 노선(9호선 등). 종착역 방향으로 자동 판별한다. */
  flipped?: Record<string, boolean>;
  /** 예측값에 곱할 보정 배율. 잰 값과 예측값이 함께 있는 구간들의 비율 중앙값이다. */
  predictedScale?: number;
  /** 모든 노선의 구간 시간을 마지막으로 잰 시각 */
  warmedAt: number;
  /** 배운 값이 없을 때 쓰는 구간 시간(초) */
  fallback: number;
  builtAt: number;
}

export const DEFAULT_SEC = 120;
/** 갈아타는 데 걷고 기다리는 시간(초) */
export const TRANSFER_SEC = 300;

export const updnOf = (v: unknown): Updn => (v === '0' || v === '상행' || v === '내선' ? 0 : 1);
export const empty = (fallback = DEFAULT_SEC): Network => ({ stations: {}, next: [{}, {}], groups: {}, seconds: {}, samples: {}, predicted: {}, warmedAt: 0, fallback, builtAt: 0 });

const validId = (id: unknown, line: string): id is string => typeof id === 'string' && /^\d{10}$/.test(id) && id.startsWith(line);

function link(net: Network, u: Updn, a: string, b: string) {
  if (a === b) return;
  const list = (net.next[u][a] ??= []);
  if (!list.includes(b)) list.push(b);
}

/** 두 방향을 함께 잇는다. a → b가 u 방향이면 b → a는 반대 방향이다. */
export function connect(net: Network, u: Updn, a: string, b: string) {
  link(net, u, a, b);
  link(net, (1 - u) as Updn, b, a);
}

/** 실시간 도착정보(realtimeStationArrival) 행을 노선도에 더한다. 운행 중인 열차가 있는 역만 들어오므로 여러 번 모은다. */
export function addArrivals(net: Network, rows: Record<string, string>[], now: number): number {
  let added = 0;
  for (const r of rows) {
    const line = r.subwayId;
    if (!LINES[line] || !validId(r.statnId, line) || !r.statnNm) continue;
    if (!net.stations[r.statnId]) added++;
    net.stations[r.statnId] = { id: r.statnId, name: r.statnNm.trim(), line };
    const u = updnOf(r.updnLine);
    if (validId(r.statnFid, line)) connect(net, u, r.statnFid, r.statnId);
    if (validId(r.statnTid, line)) connect(net, u, r.statnId, r.statnTid);
    const group = (r.statnList ?? '').split(',').filter((x) => /^\d{10}$/.test(x)).sort();
    if (group.length > 1 && group.includes(r.statnId)) for (const g of group) net.groups[g] = group[0];
  }
  if (added) net.builtAt = now;
  return added;
}

export const segKey = (a: string, b: string) => `${a}>${b}`;

/** a → b 구간 시간(초). 잰 값 → 서울시 예측값 → 노선 평균 → 기본값 순으로 쓴다. */
export function segmentSeconds(net: Network, a: string, b: string, lineAvg?: Map<string, number>): number {
  const k = segKey(a, b);
  return net.seconds[k] ?? predictedOf(net, k) ?? lineAvg?.get(net.stations[a]?.line ?? '') ?? net.fallback;
}

/** updn 방향으로 가면 from에서 to에 닿는가 */
export function reaches(net: Network, updn: Updn, from: string, to: string, max = 150): boolean {
  const seen = new Set([from]);
  let front = [from];
  for (let i = 0; i < max && front.length; i++) {
    const next: string[] = [];
    for (const a of front) for (const b of net.next[updn][a] ?? []) {
      if (b === to) return true;
      if (!seen.has(b)) { seen.add(b); next.push(b); }
    }
    front = next;
  }
  return false;
}

/** 보정한 예측 구간 시간(초) */
export function predictedOf(net: Network, k: string): number | undefined {
  const p = net.predicted?.[k];
  return p === undefined ? undefined : Math.round(p * (net.predictedScale ?? 1));
}

/** 잰 값과 예측값을 비교해 예측값 보정 배율을 정한다(비교할 구간이 50개 이상일 때). */
export function calibratePredicted(net: Network): number {
  const r: number[] = [];
  for (const [k, v] of Object.entries(net.seconds)) if (net.predicted?.[k]) r.push(v / net.predicted[k]);
  if (r.length < 50) return net.predictedScale ?? 1;
  r.sort((a, b) => a - b);
  net.predictedScale = Math.min(1.3, Math.max(0.7, r[r.length >> 1]));
  return net.predictedScale;
}

export function lineAverages(net: Network): Map<string, number> {
  const sum = new Map<string, [number, number]>();
  const scaled = Object.fromEntries(Object.keys(net.predicted ?? {}).map((k) => [k, predictedOf(net, k)!]));
  for (const [k, v] of Object.entries({ ...scaled, ...net.seconds })) {
    const line = net.stations[k.split('>')[0]]?.line;
    if (!line) continue;
    const [s, n] = sum.get(line) ?? [0, 0];
    sum.set(line, [s + v, n + 1]);
  }
  return new Map([...sum].map(([l, [s, n]]) => [l, s / n]));
}

/** 2·3·4호선 일부로 만든 개발용 노선도. 실시간 키가 없을 때 모의 열차와 함께 쓴다. */
export const SEED: { line: string; first: number; names: string[]; loop?: boolean; upAscending: boolean }[] = [
  {
    line: '1002', first: 201, loop: true, upAscending: true, names: [
      '시청', '을지로입구', '을지로3가', '을지로4가', '동대문역사문화공원', '신당', '상왕십리', '왕십리',
      '한양대', '뚝섬', '성수', '건대입구', '구의', '강변', '잠실나루', '잠실', '잠실새내', '종합운동장',
      '삼성', '선릉', '역삼', '강남', '교대', '서초', '방배', '사당', '낙성대', '서울대입구', '봉천', '신림',
      '신대방', '구로디지털단지', '대림', '신도림', '문래', '영등포구청', '당산', '합정', '홍대입구', '신촌',
      '이대', '아현', '충정로',
    ],
  },
  {
    line: '1003', first: 319, upAscending: false, names: [
      '지축', '구파발', '연신내', '불광', '녹번', '홍제', '무악재', '독립문', '경복궁', '안국', '종로3가',
      '을지로3가', '충무로', '동대입구', '약수', '금호', '옥수', '압구정', '신사', '잠원', '고속터미널', '교대',
      '남부터미널', '양재', '매봉', '도곡', '대치', '학여울', '대청', '일원', '수서', '가락시장', '경찰병원', '오금',
    ],
  },
  {
    line: '1004', first: 411, upAscending: false, names: [
      '노원', '창동', '쌍문', '수유', '미아', '미아사거리', '길음', '성신여대입구', '한성대입구', '혜화', '동대문',
      '동대문역사문화공원', '충무로', '명동', '회현', '서울역', '숙대입구', '삼각지', '신용산', '이촌', '동작',
      '총신대입구(이수)', '사당', '남태령',
    ],
  },
];

export const seedId = (line: string, code: number) => `${line}${String(code).padStart(6, '0')}`;

export function seedNetwork(sec: number): Network {
  const net = empty(sec);
  for (const { line, first, names, loop, upAscending } of SEED) {
    const ids = names.map((name, i) => {
      const id = seedId(line, first + i);
      net.stations[id] = { id, name, line };
      return id;
    });
    const u: Updn = upAscending ? 0 : 1; // 번호가 커지는 방향
    for (let i = 0; i + 1 < ids.length; i++) connect(net, u, ids[i], ids[i + 1]);
    if (loop) connect(net, u, ids[ids.length - 1], ids[0]);
  }
  // 이름이 같은 역끼리 환승
  const byName = new Map<string, string[]>();
  for (const s of Object.values(net.stations)) byName.set(s.name, [...(byName.get(s.name) ?? []), s.id]);
  for (const ids of byName.values()) if (ids.length > 1) for (const id of ids) net.groups[id] = ids[0];
  net.builtAt = 1;
  return net;
}
