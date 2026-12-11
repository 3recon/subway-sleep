// 서울시 역사마스터 정보(subwayStationMaster)에서 역 좌표를 받아 shared/coords.json으로 저장한다.
// 노선도(data/network.json)의 역과 노선·역 이름으로 맞춘다. 실행: node --env-file=.env scripts/coords.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { LINES } from '../shared/lines.ts';
import { stationKey } from '../shared/route.ts';
import type { Network } from '../shared/network.ts';

const KEY = process.env.SEOUL_API_KEY?.trim();
if (!KEY) throw new Error('SEOUL_API_KEY가 없어요');
const res = await fetch(`http://openapi.seoul.go.kr:8088/${KEY}/json/subwayStationMaster/1/1000/`);
const rows: { BLDN_NM: string; ROUTE: string; LAT: string; LOT: string }[] = (await res.json()).subwayStationMaster?.row ?? [];
const net: Network = JSON.parse(readFileSync('data/network.json', 'utf8'));

// 노선 이름 → 노선 id ('1호선' → '1001', '수인분당선' → '1075' 등)
const lineOf = (route: string) => Object.entries(LINES).find(([, l]) => l.name === route || l.name.replace(/선$/, '') === route.replace(/선$/, ''))?.[0];
const key = (name: string) => stationKey({ id: '', name, line: '' });
/** 괄호·띄어쓰기·순환 표기를 뺀 느슨한 이름 */
const loose = (name: string) => name.replace(/\(.*?\)/g, '').replace(/순환$/, '').replace(/[\s.·]/g, '').replace(/역$/, '');

const byLine = new Map<string, [number, number]>();
const byName = new Map<string, [number, number]>();
const byLoose = new Map<string, [number, number]>();
for (const r of rows) {
  const at: [number, number] = [Number(r.LAT), Number(r.LOT)];
  if (!at[0] || !at[1]) continue;
  const line = lineOf(r.ROUTE);
  if (line) byLine.set(`${line}:${key(r.BLDN_NM)}`, at);
  if (!byName.has(key(r.BLDN_NM))) byName.set(key(r.BLDN_NM), at);
  if (!byLoose.has(loose(r.BLDN_NM))) byLoose.set(loose(r.BLDN_NM), at);
}

const out: Record<string, [number, number]> = {};
const missing: string[] = [];
for (const s of Object.values(net.stations)) {
  const k = key(s.name);
  const at = byLine.get(`${s.line}:${k}`) ?? byLine.get(`${s.line}:${stationKey(s)}`) ?? byName.get(k) ?? byName.get(stationKey(s)) ?? byLoose.get(loose(s.name));
  if (at) out[s.id] = at;
  else missing.push(`${LINES[s.line]?.name ?? s.line} ${s.name}`);
}
writeFileSync('shared/coords.json', JSON.stringify(out));
console.log(`역 ${Object.keys(net.stations).length}개 중 ${Object.keys(out).length}개 좌표, 못 찾은 역 ${missing.length}개`);
if (missing.length) console.log(missing.join(', '));
console.log('노선 이름:', [...new Set(rows.map((r) => r.ROUTE))].join(', '));
