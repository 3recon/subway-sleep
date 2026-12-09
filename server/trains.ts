import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { parseTrains, type Train } from '../shared/engine.ts';
import { LINES } from '../shared/lines.ts';
import { addArrivals, empty, seedNetwork, segKey, type Network } from '../shared/network.ts';
import { simulate } from './sim.ts';

const KEY = process.env.SEOUL_API_KEY?.trim() ?? '';
const LIMIT = Number(process.env.DAILY_LIMIT || 1000);
const SIM_SEC = Number(process.env.SIM_SEC || 15);
const STORE = 'data/network.json';
const BASE = 'http://swopenapi.seoul.go.kr/api/subway';
/** 노선도는 하루에 한 번 실시간 도착정보로 새로 모은다(호출 몇 번). */
const NETWORK_TTL = 24 * 3600_000;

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

/** 실시간 도착정보 전체를 받아 노선도에 더한다. */
async function collectNetwork() {
  const first = await callApi('realtimeStationArrival/ALL');
  if (!first) { failedAt = Date.now(); return; } // 운행이 끝난 시간
  const rows: Record<string, string>[] = [...(first.realtimeArrivalList ?? [])];
  const total = Number(first.errorMessage?.total ?? rows.length);
  // 한 번에 다 오지 않으면 1000건씩 나눠 받는다.
  for (let s = rows.length; s < total && s < 10_000; s += 1000) {
    const more = await callApi(`realtimeStationArrival/${s}/${s + 999}/ALL`).catch(() => null);
    if (!more?.realtimeArrivalList?.length) break;
    rows.push(...more.realtimeArrivalList);
  }
  const added = addArrivals(network, rows, Date.now());
  network.builtAt = Date.now();
  dirty = true;
  console.log(`[노선도] 실시간 도착정보 ${rows.length}건, 새 역 ${added}개, 전체 ${Object.keys(network.stations).length}개 역`);
}

let collecting: Promise<void> | null = null;
let failedAt = 0;
/** 실패하면 하루 호출 한도를 아끼려고 한동안 다시 시도하지 않는다. */
const RETRY_AFTER = 10 * 60_000;
/** 노선도가 비었거나 오래됐으면 다시 모은다. */
export function refreshNetwork(): Promise<void> {
  if (simulated || Date.now() - network.builtAt < NETWORK_TTL || Date.now() - failedAt < RETRY_AFTER) return Promise.resolve();
  return (collecting ??= collectNetwork()
    .catch((e) => { failedAt = Date.now(); console.error('[노선도]', (e as Error).message); })
    .finally(() => { collecting = null; }));
}

// --- 실제 열차 움직임으로 구간 시간을 배운다 ---
interface Seen { station: string; at: number }
const history = new Map<string, { updn: number; byStatus: Record<number, Seen>; seenAt: number }>();

/** 같은 열차가 이웃한 역에서 같은 상태(도착 → 도착 등)가 되기까지 걸린 시간을 구간 시간으로 본다. */
export function learn(net: Network, trains: Train[], now: number) {
  for (const t of trains) {
    const key = `${t.line}:${t.trainNo}`;
    let h = history.get(key);
    if (!h || h.updn !== t.updn) history.set(key, h = { updn: t.updn, byStatus: {}, seenAt: now });
    h.seenAt = now;
    const prev = h.byStatus[t.status];
    h.byStatus[t.status] = { station: t.station, at: t.receivedAt };
    if (!prev || prev.station === t.station || !(net.next[t.updn][prev.station] ?? []).includes(t.station)) continue;
    const dt = (t.receivedAt - prev.at) / 1000;
    if (dt < 20 || dt > 900) continue;
    const k = segKey(prev.station, t.station);
    const old = net.seconds[k];
    // 최근 값을 더 크게 반영해 지연이 생기면 바로 따라간다.
    net.seconds[k] = Math.round(old ? old * 0.6 + dt * 0.4 : dt);
    dirty = true;
  }
  for (const [k, h] of history) if (now - h.seenAt > 3600_000) history.delete(k);
}

// --- 노선별 열차 위치 ---
const cache = new Map<string, { at: number; trains: Train[] }>();
const pending = new Map<string, Promise<Train[]>>();
const TTL = 20_000; // 여러 사용자가 같은 결과를 나눠 쓴다.

async function fetchLine(line: string): Promise<Train[]> {
  const body = await callApi(`realtimePosition/0/300/${encodeURIComponent(LINES[line].name)}`);
  const trains = body ? parseTrains(body.realtimePositionList ?? []).filter((t) => t.line === line) : [];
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
