import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import { parseTracker, Rides, type Ride } from './rides.ts';
import { messengerFromEnv } from './toss.ts';
import { getNetwork, getTrains, refreshNetwork, simulated } from './trains.ts';

const PORT = Number(process.env.PORT || 8787);
const ORIGINS = new Set((process.env.ALLOWED_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
const MAX_RIDES = 5000;
const STORE = 'data/rides.json';

const toss = messengerFromEnv();

// 서버가 다시 시작돼도 진행 중인 알람을 잃지 않게 파일에 남긴다.
function load(): Ride[] {
  try { return JSON.parse(readFileSync(STORE, 'utf8')); } catch { return []; }
}
function save(list: Ride[]) {
  try {
    mkdirSync('data', { recursive: true });
    writeFileSync(`${STORE}.tmp`, JSON.stringify(list), { mode: 0o600 });
    renameSync(`${STORE}.tmp`, STORE);
  } catch (e) {
    console.error('[저장]', (e as Error).message);
  }
}

refreshNetwork();
setInterval(refreshNetwork, 3600_000);

const rides = new Rides({ getTrains, push: toss.push, onChange: save }, toss.mode === 'off' ? [] : load());
setInterval(() => rides.tick(Date.now()).catch((e) => console.error('[추적]', e)), 2000);

async function readJson(req: IncomingMessage): Promise<any> {
  let text = '';
  for await (const chunk of req) {
    text += chunk;
    if (text.length > 32_768) throw new Error('too large');
  }
  return JSON.parse(text);
}

async function handle(req: IncomingMessage): Promise<[status: number, body?: unknown]> {
  const url = new URL(req.url ?? '/', 'http://x');
  const path = url.pathname;
  if (req.method === 'OPTIONS') return [204];
  if (req.method === 'GET' && path === '/api/network') {
    await refreshNetwork();
    const network = getNetwork();
    if (!Object.keys(network.stations).length) return [503, { error: '노선 정보를 아직 받지 못했어요. 열차 운행 시간에 다시 시도해 주세요.' }];
    return [200, { simulated, network }];
  }
  if (req.method === 'GET' && path === '/api/positions') {
    try {
      return [200, { simulated, trains: await getTrains(url.searchParams.get('line') ?? '') }];
    } catch (e) {
      console.error('[positions]', (e as Error).message);
      return [502, { error: '실시간 정보를 가져오지 못했어요' }];
    }
  }
  if (req.method === 'GET' && path === '/api/push') return [200, { mode: toss.mode, templateCode: toss.templateCode }];

  const match = /^\/api\/rides(?:\/([\w-]+)(?:\/(ack))?)?$/.exec(path);
  if (!match || toss.mode === 'off') return [404, { error: 'not found' }];
  const [, id, action] = match;

  if (req.method === 'POST' && id && action) return rides.ack(id) ? [204] : [404];
  if (req.method === 'DELETE' && id && !action) { rides.remove(id); return [204]; }
  if ((req.method === 'POST' && !id) || (req.method === 'PUT' && id && !action)) {
    let body: any;
    try { body = await readJson(req); } catch { return [400, { error: '잘못된 요청이에요' }]; }
    const tracker = parseTracker(body, Date.now(), getNetwork());
    if (!tracker) return [400, { error: '잘못된 요청이에요' }];
    if (id) return rides.replace(id, tracker) ? [204] : [404];

    if (rides.size >= MAX_RIDES) return [503, { error: '지금은 이용자가 많아요' }];
    if (typeof body.code !== 'string' || body.code.length > 1024) return [400, { error: '잘못된 요청이에요' }];
    try {
      const anonKey = await toss.exchange(body.code);
      return [201, { id: rides.add(anonKey, tracker, Date.now()).id }];
    } catch (e) {
      console.error('[등록]', (e as Error).message);
      return [401, { error: '사용자를 확인하지 못했어요' }];
    }
  }
  return [404, { error: 'not found' }];
}

createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  }
  res.setHeader('Vary', 'Origin');
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const [status, body] = await handle(req).catch((e): [number, unknown] => {
    console.error(e);
    return [500, { error: '서버 오류' }];
  });
  res.statusCode = status;
  res.end(body === undefined ? undefined : JSON.stringify(body));
}).listen(PORT, () => console.log(`서버 http://localhost:${PORT} (${simulated ? '모의' : '실시간'} 데이터, 푸시 ${toss.mode})`));
