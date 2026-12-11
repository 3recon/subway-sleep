import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { parseTrains, type Train } from '../shared/engine.ts';
import { LINES } from '../shared/lines.ts';
import { addArrivals, calibratePredicted, empty, lineAverages, reaches, seedNetwork, segKey, segmentSeconds, updnOf, type Network, type Updn } from '../shared/network.ts';
import { simulate } from './sim.ts';

const KEY = process.env.SEOUL_API_KEY?.trim() ?? '';
const LIMIT = Number(process.env.DAILY_LIMIT || 1000);
const SIM_SEC = Number(process.env.SIM_SEC || 15);
const STORE = 'data/network.json';
const BASE = 'http://swopenapi.seoul.go.kr/api/subway';

export const simulated = !KEY;

function loadNetwork(): Network {
  if (simulated) return seedNetwork(SIM_SEC);
  try { return { ...empty(), ...JSON.parse(readFileSync(STORE, 'utf8')) }; } catch { return empty(); }
}

let network = loadNetwork();
export const getNetwork = () => network;

let dirty = false;
function saveNetwork() {
  if (simulated || !dirty) return;
  dirty = false;
  try {
    mkdirSync('data', { recursive: true });
    writeFileSync(`${STORE}.tmp`, JSON.stringify(network));
    renameSync(`${STORE}.tmp`, STORE);
  } catch (e) {
    console.error('[노선도 저장]', (e as Error).message);
  }
}
setInterval(saveNetwork, 60_000).unref();

// --- 서울시 API 호출(하루 한도 관리) ---
let day = '';
let calls = 0;
async function callApi(path: string): Promise<any> {
  const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10); // KST
  if (today !== day) { day = today; calls = 0; }
  if (calls >= LIMIT) throw new Error('오늘의 API 호출 한도를 모두 썼어요');
  calls++;
  const res = await fetch(`${BASE}/${KEY}/json/${path}`, { signal: AbortSignal.timeout(10_000) });
  const body = (await res.json()) as any;
  const code = body.errorMessage?.code ?? body.code;
  if (code === 'INFO-200') return null; // 운행 중인 열차 없음
  if (code !== 'INFO-000') throw new Error(`서울시 API 오류 ${code}`);
  return body;
}

/** 실시간 도착정보(일괄) 전체. 운행이 끝난 시간이면 null. */
async function fetchAllArrivals(): Promise<Record<string, string>[] | null> {
  const first = await callApi('realtimeStationArrival/ALL');
  if (!first) return null;
  const rows: Record<string, string>[] = [...(first.realtimeArrivalList ?? [])];
  const total = Number(first.errorMessage?.total ?? rows.length);
  // 한 번에 다 오지 않으면 1000건씩 나눠 받는다.
  for (let s = rows.length; s < total && s < 10_000; s += 1000) {
    const more = await callApi(`realtimeStationArrival/${s}/${s + 999}/ALL`).catch(() => null);
    if (!more?.realtimeArrivalList?.length) break;
    rows.push(...more.realtimeArrivalList);
  }
  return rows;
}

const kst = (v: string) => Date.parse(`${v?.replace(' ', 'T')}+09:00`);

/** 일괄 도착정보에서 지금 역에 진입·도착·출발한 열차만 뽑는다(열차 위치와 같은 뜻). */
export function trainsFromArrivals(rows: Record<string, string>[]): Train[] {
  const seen = new Set<string>();
  const out: Train[] = [];
  for (const r of rows) {
    if (!['0', '1', '2'].includes(r.arvlCd) || !r.btrainNo || !LINES[r.subwayId]) continue;
    const key = `${r.subwayId}:${r.btrainNo}`;
    const receivedAt = kst(r.recptnDt);
    if (seen.has(key) || Number.isNaN(receivedAt)) continue;
    seen.add(key);
    out.push({
      trainNo: r.btrainNo, line: r.subwayId, station: r.statnId, updn: updnOf(r.updnLine), status: Number(r.arvlCd),
      receivedAt, terminal: r.bstatnId ?? '', express: !!r.btrainSttus && r.btrainSttus !== '일반',
    });
  }
  return out;
}

/** 같은 열차가 이웃한 두 역에 도착할 예정 시각(barvlDt)의 차이를 구간 시간 예측값으로 쓴다. 잰 값이 없는 구간을 처음부터 채운다. */
export function learnPredicted(net: Network, rows: Record<string, string>[]): number {
  const byTrain = new Map<string, Record<string, string>[]>();
  for (const r of rows) {
    if (!(Number(r.barvlDt) > 0) || !r.btrainNo) continue;
    const k = `${r.subwayId}:${r.btrainNo}:${updnOf(r.updnLine)}`;
    byTrain.set(k, [...(byTrain.get(k) ?? []), r]);
  }
  let n = 0;
  for (const list of byTrain.values()) {
    for (const a of list) for (const b of list) {
      const u = updnOf(a.updnLine);
      if (a === b || !(net.next[u][a.statnId] ?? []).includes(b.statnId)) continue;
      const dt = (kst(b.recptnDt) - kst(a.recptnDt)) / 1000 + Number(b.barvlDt) - Number(a.barvlDt);
      if (dt < 20 || dt > 600) continue;
      const k = segKey(a.statnId, b.statnId);
      const old = net.predicted[k];
      net.predicted[k] = Math.round(old ? old * 0.5 + dt * 0.5 : dt);
      n++;
    }
  }
  return n;
}

/** 잰 구간 시간이 전체 구간의 몇 %인가. 노선을 주면 그 노선만 본다. */
export function coverage(net: Network, line?: string): number {
  let total = 0, measured = 0;
  for (const u of [0, 1] as const) for (const [a, list] of Object.entries(net.next[u])) {
    if (line && net.stations[a]?.line !== line) continue;
    for (const b of list) {
      total++;
      if (net.seconds[segKey(a, b)]) measured++;
    }
  }
  return total ? measured / total : 0;
}

/** 일괄 도착정보에는 역에 막 도착한 열차가 적게 나오는 노선(2·9호선 등)이 있어, 덜 잰 노선은 열차 위치 정보로 직접 잰다. */
const WARMUP_LINES = 3;
async function measureWeakLines() {
  const weak = Object.keys(LINES)
    .map((l) => [l, coverage(network, l)] as const)
    .filter(([, c]) => c < 0.85)
    .sort((a, b) => a[1] - b[1])
    .slice(0, WARMUP_LINES);
  await Promise.all(weak.map(([l]) => fetchLine(l).catch(() => null)));
}

/** 일괄 도착정보 한 번: 노선도, 예측 시간, 열차 움직임으로 잰 시간을 함께 갱신한다. */
async function snapshot() {
  const rows = await fetchAllArrivals();
  if (!rows) return false;
  const now = Date.now();
  const added = addArrivals(network, rows, now);
  network.builtAt = now;
  const predicted = learnPredicted(network, rows);
  learn(network, trainsFromArrivals(rows), now);
  calibratePredicted(network);
  dirty = true;
  if (added) console.log(`[노선도] 새 역 ${added}개, 전체 ${Object.keys(network.stations).length}개 역`);
  return predicted >= 0;
}

/** 열차가 다니는 시간(KST 05:20 ~ 01:00) */
function inService(now: number) {
  const d = new Date(now + 9 * 3600_000);
  const m = d.getUTCHours() * 60 + d.getUTCMinutes();
  return m >= 5 * 60 + 20 || m < 60;
}

const WARMUP_MS = Number(process.env.WARMUP_MIN ?? 20) * 60_000;
const WARMUP_DONE = 0.9;
const WARMUP_EVERY = 30_000;
const REFRESH_EVERY = 10 * 60_000;
const WARMUP_AGAIN = 7 * 24 * 3600_000;

/**
 * 처음부터 정확하도록, 잰 구간이 적거나 오래됐으면 서버가 켜질 때 30초 간격으로 일괄 도착정보를 받아
 * 모든 노선의 열차 움직임으로 구간 시간을 잰다(최대 20분, 약 40회 호출에 덜 잰 노선 위치 조회 최대 120회, 90%를 재면 일찍 끝남). 그 뒤에는 10분마다 한 번 갱신한다.
 */
export function startCollector() {
  if (simulated) return;
  let warmUntil = 0;
  const tick = async () => {
    const now = Date.now();
    let wait = REFRESH_EVERY;
    if (inService(now)) {
      const since = now - network.warmedAt;
      if (!warmUntil && (since > WARMUP_AGAIN || (coverage(network) < 0.5 && since > 3600_000))) {
        warmUntil = now + WARMUP_MS;
        console.log(`[구간 시간] 모든 노선의 열차 움직임을 ${WARMUP_MS / 60_000}분 동안 재요 (지금 ${Math.round(coverage(network) * 100)}%)`);
      }
      try {
        await snapshot();
        if (warmUntil > 0) await measureWeakLines();
      } catch (e) {
        console.error('[구간 시간]', (e as Error).message);
      }
      if (warmUntil > 0 && now < warmUntil && coverage(network) < WARMUP_DONE) wait = WARMUP_EVERY;
      else if (warmUntil > 0) {
        network.warmedAt = now;
        warmUntil = 0;
        console.log(`[구간 시간] 잰 구간 ${Math.round(coverage(network) * 100)}%, 나머지는 서울시 예측 시간(보정 ×${(network.predictedScale ?? 1).toFixed(2)})으로 채워요`);
      }
    }
    setTimeout(tick, wait).unref();
  };
  tick();
}

let collecting: Promise<unknown> | null = null;
let failedAt = 0;
/** 실패하면 하루 호출 한도를 아끼려고 한동안 다시 시도하지 않는다. */
const RETRY_AFTER = 10 * 60_000;
/** 노선도가 비었으면 바로 한 번 모은다. */
export function refreshNetwork(): Promise<void> {
  if (simulated || Object.keys(network.stations).length || Date.now() - failedAt < RETRY_AFTER) return Promise.resolve();
  return (collecting ??= snapshot()
    .then((ok) => { if (!ok) failedAt = Date.now(); })
    .catch((e) => { failedAt = Date.now(); console.error('[노선도]', (e as Error).message); })
    .finally(() => { collecting = null; })).then(() => {});
}

// --- 실제 열차 움직임으로 구간 시간을 배운다 ---
const SAMPLES = 5;
const median = (l: number[]) => {
  const s = [...l].sort((a, b) => a - b);
  return s.length % 2 ? s[s.length >> 1] : Math.round((s[s.length / 2 - 1] + s[s.length / 2]) / 2);
};
interface Seen { station: string; at: number }
const history = new Map<string, { updn: number; byStatus: Record<number, Seen>; seenAt: number }>();

/** from에서 to까지 진행 방향으로 이어지는 역들(최대 MAX_SPAN 구간). 없으면 null */
const MAX_SPAN = 6;
function spanPath(net: Network, updn: Updn, from: string, to: string): string[] | null {
  const walk = (path: string[]): string[] | null => {
    const at = path[path.length - 1];
    if (at === to) return path;
    if (path.length > MAX_SPAN) return null;
    for (const n of net.next[updn][at] ?? []) {
      if (path.includes(n)) continue;
      const found = walk([...path, n]);
      if (found) return found;
    }
    return null;
  };
  return walk([from]);
}

function record(net: Network, k: string, sec: number) {
  // 최근 측정 5개의 중앙값. 한 번 튀는 값은 무시하고, 지연이 이어지면 바로 따라간다.
  const list = [...(net.samples[k] ?? []), Math.round(sec)].slice(-SAMPLES);
  net.samples[k] = list;
  net.seconds[k] = median(list);
  dirty = true;
}

/**
 * 같은 열차가 앞쪽 역에서 같은 상태(도착 → 도착 등)가 되기까지 걸린 시간을 잰다.
 * 위치가 몇 분에 한 번씩만 갱신되는 노선(9호선, 공항철도 등)은 여러 역을 건너뛰므로,
 * 그 사이 걸린 시간을 지금 아는 구간 시간 비율대로 나눠 각 구간에 넣는다. 서지 않고 지나가는 급행은 재지 않는다.
 */
export function learn(net: Network, trains: Train[], now: number) {
  for (const t of trains) {
    if (t.express) continue;
    const key = `${t.line}:${t.trainNo}`;
    let h = history.get(key);
    if (!h || h.updn !== t.updn) history.set(key, h = { updn: t.updn, byStatus: {}, seenAt: now });
    h.seenAt = now;
    const prev = h.byStatus[t.status];
    h.byStatus[t.status] = { station: t.station, at: t.receivedAt };
    if (!prev || prev.station === t.station) continue;
    const path = spanPath(net, t.updn, prev.station, t.station);
    if (!path) continue;
    const dt = (t.receivedAt - prev.at) / 1000;
    const n = path.length - 1;
    if (dt < 20 * n || dt > 900 * n) continue;
    if (n === 1) { record(net, segKey(path[0], path[1]), dt); continue; }
    const avg = lineAverages(net);
    const est = path.slice(1).map((b, i) => segmentSeconds(net, path[i], b, avg));
    const sum = est.reduce((a, b) => a + b, 0);
    path.slice(1).forEach((b, i) => record(net, segKey(path[i], b), (dt * est[i]) / sum));
  }
  for (const [k, h] of history) if (now - h.seenAt > 3600_000) history.delete(k);
}

// --- 노선별 열차 위치 ---
const cache = new Map<string, { at: number; trains: Train[] }>();
const pending = new Map<string, Promise<Train[]>>();
const TTL = 20_000; // 여러 사용자가 같은 결과를 나눠 쓴다.

/** 노선별로 실제로 움직인 열차가 노선도의 어느 방향으로 갔는지 센 표 [그대로, 반대로] */
const votes = new Map<string, [number, number]>();
/** 열차마다 위치 정보에 마지막으로 찍힌 역 */
const lastSeen = new Map<string, string>();

/**
 * 위치 정보의 상·하행 번호가 노선도와 반대인 노선(9호선)을 알아내 바로잡는다.
 * 같은 열차가 A역에서 B역으로 움직였을 때, 받은 방향 번호로 A에서 B에 닿는지 본다.
 * 종착역으로 판단하면 순환선(2호선)에서 틀리므로 실제 움직임만 쓴다.
 */
export function fixDirections(net: Network, line: string, trains: Train[]): Train[] {
  const v = votes.get(line) ?? [0, 0];
  for (const t of trains) {
    const key = `${line}:${t.trainNo}`;
    const prev = lastSeen.get(key);
    lastSeen.set(key, t.station);
    if (!prev || prev === t.station) continue;
    const same = reaches(net, t.updn, prev, t.station, 4);
    const flip = reaches(net, (1 - t.updn) as Updn, prev, t.station, 4);
    if (same !== flip) v[same ? 0 : 1]++;
  }
  votes.set(line, v);
  if (v[0] + v[1] >= 6) {
    const flipped = v[1] > v[0] * 3;
    if (!!net.flipped?.[line] !== flipped && (flipped || v[0] > v[1] * 3)) {
      net.flipped = { ...net.flipped, [line]: flipped };
      dirty = true;
      console.log(`[방향] ${LINES[line]?.name ?? line} 위치 정보의 상·하행을 ${flipped ? '반대로' : '그대로'} 읽어요 (움직인 열차 ${v[0]}:${v[1]})`);
    }
  }
  if (lastSeen.size > 5000) lastSeen.clear();
  return net.flipped?.[line] ? trains.map((t) => ({ ...t, updn: (1 - t.updn) as Updn })) : trains;
}

async function fetchLine(line: string): Promise<Train[]> {
  const body = await callApi(`realtimePosition/0/300/${encodeURIComponent(LINES[line].name)}`);
  const raw = body ? parseTrains(body.realtimePositionList ?? []).filter((t) => t.line === line) : [];
  const trains = fixDirections(network, line, raw);
  learn(network, trains, Date.now());
  return trains;
}

export async function getTrains(line: string): Promise<Train[]> {
  if (!LINES[line]) throw new Error('모르는 노선이에요');
  if (simulated) return simulate(line, Date.now(), SIM_SEC);
  const hit = cache.get(line);
  if (hit && Date.now() - hit.at < TTL) return hit.trains;
  let p = pending.get(line);
  if (!p) {
    p = fetchLine(line)
      .then((trains) => { cache.set(line, { at: Date.now(), trains }); return trains; })
      .finally(() => pending.delete(line));
    pending.set(line, p);
  }
  return p;
}
