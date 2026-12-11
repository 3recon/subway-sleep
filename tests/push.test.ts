import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseTracker, Rides } from '../server/rides.ts';
import { simulate } from '../server/sim.ts';
import { createToss, messengerFromEnv } from '../server/toss.ts';
import { legOf, lenOf, nameAt, progressNow, type Train } from '../shared/engine.ts';
import { seedId, seedNetwork } from '../shared/network.ts';
import { findRoute } from '../shared/route.ts';

const SEC = 122;
const net = seedNetwork(SEC);
const T0 = Date.parse('2026-12-08T08:00:00+09:00');
const legsOf = (from: string, to: string) => findRoute(net, from, to)!.legs.map(({ updn, path }) => ({ updn, path }));
const body = (over: object = {}, legs: unknown[] = legsOf('강남', '신림')) => ({ trip: { legs, mode: 'waiting', lead: 1 }, trainNo: null, progress: null, ...over });
const parse = (b: unknown, now: number) => parseTracker(b, now, net);

describe('위치를 알려 준 알람', () => {
  it('사용자가 정한 위치면 서버도 그 근처 열차를 찾도록 표시한다', () => {
    expect(parse(body({ mode: 'onboard', progress: 4, placed: true }), T0)?.placedAt).toBe(T0);
    expect(parse(body({ mode: 'onboard', progress: 4 }), T0)?.placedAt).toBeUndefined();
    expect(parse(body({ placed: true }), T0)?.placedAt).toBeUndefined(); // 위치 없이 표시만 오면 무시
  });
});

describe('서버 추적', () => {
  let sent: { at: number; who: string; station: string }[];
  let now: number;
  let feed: (line: string) => Promise<Train[]>;
  const make = (push?: () => Promise<void>) => new Rides({
    getTrains: (line) => feed(line),
    push: async (who, station) => { await push?.(); sent.push({ at: now, who, station }); },
  });
  const run = async (r: Rides, until: number, each?: () => void) => {
    for (; now < until; now += 2000) { await r.tick(now); each?.(); }
  };
  const left = (r: Rides, id: string) => { const t = r.get(id)!.tracker; return lenOf(legOf(t)) - progressNow(t, now)!; };
  beforeEach(() => {
    sent = []; now = T0; feed = async (line) => simulate(line, now, SEC);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('앱이 꺼져 있어도 2역 전 1번, 1역 전 4번, 도착 4번 보내고 정리한다', async () => {
    const r = make();
    const { id } = r.add('u1', parse(body(), now)!, now);
    const at: number[] = [];
    await run(r, T0 + 60 * SEC * 1000, () => { while (at.length < sent.length) at.push(left(r, id)); });
    expect(sent.every((s) => s.who === 'u1' && s.station === '신림')).toBe(true);
    expect(at.filter((x) => x > 1.05)).toHaveLength(1);
    expect(at.filter((x) => x > 0.2 && x <= 1.05)).toHaveLength(4);
    expect(at.filter((x) => x <= 0.2)).toHaveLength(4);
    expect(r.size).toBe(0);
    const perMinute = sent.map((s) => sent.filter((o) => o.at >= s.at && o.at < s.at + 60_000).length);
    expect(Math.max(...perMinute)).toBeLessThanOrEqual(10);
  });

  it('갈아타는 길이면 환승역에서도 깨우고 다음 열차를 찾아 끝까지 따라간다', async () => {
    const r = make();
    r.add('u1', parse(body({}, legsOf('강남', '종로3가')), now)!, now);
    await run(r, T0 + 80 * SEC * 1000);
    const stations = sent.map((s) => s.station);
    expect(stations).toContain('교대');
    expect(stations.at(-1)).toBe('종로3가');
    expect(stations.indexOf('종로3가')).toBeGreaterThan(stations.lastIndexOf('교대'));
    expect(stations.filter((s) => s === '종로3가')).toHaveLength(1 + 4 + 4);
    expect(r.size).toBe(0);
  });

  it('알람을 끄면 그 단계는 더 보내지 않지만 도착할 때 다시 알린다', async () => {
    const r = make();
    const { id } = r.add('u1', parse(body(), now)!, now);
    await run(r, T0 + 60 * SEC * 1000, () => { if (sent.length === 2) r.ack(id); });
    expect(sent).toHaveLength(1 + 1 + 4);
  });

  it('앱이 먼저 울려 끈 알람은 서버가 늦게 따라와도 보내지 않는다', async () => {
    const r = make();
    const { id } = r.add('u1', parse(body(), now)!, now);
    await run(r, T0 + 60 * SEC * 1000, () => { if (sent.length === 1 && left(r, id) < 1.1) r.ack(id); });
    expect(sent).toHaveLength(1 + 4);
  });

  it('끝내면 아무것도 보내지 않는다', async () => {
    const r = make();
    const { id } = r.add('u1', parse(body(), now)!, now);
    await run(r, T0 + 3 * SEC * 1000);
    r.remove(id);
    await run(r, T0 + 60 * SEC * 1000);
    expect(sent).toEqual([]);
  });

  it('열차 정보가 끊겨도 깨운다', async () => {
    const r = make();
    r.add('u1', parse(body({ trainNo: '2502', progress: 1 }), now)!, now);
    feed = async () => { throw new Error('down'); };
    await run(r, T0 + 20 * SEC * 1000);
    expect(sent.length).toBe(9);
    expect((sent[1].at - T0) / 1000 / SEC).toBeCloseTo(6, 1); // 남은 7역 중 1역 전
  });

  it('발송에 실패하면 다시 시도하되 무한히 반복하지 않는다', async () => {
    let calls = 0;
    const r = make(async () => { if (++calls <= 2) throw new Error('fail'); });
    r.add('u1', parse(body(), now)!, now);
    await run(r, T0 + 60 * SEC * 1000);
    expect(sent.length).toBe(8); // 2역 전 2회 실패, 이후 정상
    calls = -1e9;
    let dead = 0;
    const d = make(async () => { dead++; throw new Error('fail'); });
    d.add('u2', parse(body(), now)!, now);
    await run(d, now + 60 * SEC * 1000);
    expect(dead).toBeLessThanOrEqual(18);
  });

  it('같은 사람이 다시 시작하면 이전 알람을 대신한다', () => {
    const r = make();
    const a = r.add('u1', parse(body(), now)!, now);
    r.add('u1', parse(body(), now)!, now);
    r.add('u2', parse(body(), now)!, now);
    expect(r.size).toBe(2);
    expect(r.get(a.id)).toBeUndefined();
  });

  it('잘못된 요청을 거른다', () => {
    const [leg] = legsOf('강남', '신림');
    const gap = { ...leg, path: [leg.path[0], leg.path[2]] }; // 이웃하지 않은 역
    const mixed = { ...leg, path: [seedId('1002', 223), seedId('1003', 340)] }; // 다른 노선
    const wrongWay = { ...leg, updn: 1 - leg.updn };
    for (const bad of [null, {}, body({}, []), body({}, [gap]), body({}, [mixed]), body({}, [wrongWay]), body({}, [{ ...leg, path: ['x', 'y'] }]),
      body({ trip: { legs: [leg], mode: 'waiting', lead: 9 } }), body({ leg: 1 }), body({ trainNo: '2502' }), body({ trainNo: {}, progress: 1 }),
      body({ progress: 'x' }), body({ progress: 999 })])
      expect(parse(bad, T0)).toBeNull();
    const t = parse(body(), T0)!;
    expect(nameAt(legOf(t), lenOf(legOf(t)))).toBe('신림');
    expect(legOf(t).times).toHaveLength(8);
  });
});

describe('토스 API (mTLS)', () => {
  let dir: string, server: Server, base: string;
  let seen: any[];
  let reply: object;
  const pem = (f: string) => readFileSync(path.join(dir, f));
  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), 'toss-'));
    const openssl = process.platform === 'win32' ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl';
    for (const [n, cn] of [['server', 'localhost'], ['client', 'subway-alarm']])
      execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', `/CN=${cn}`, '-addext', 'subjectAltName=DNS:localhost',
        '-keyout', path.join(dir, `${n}.key`), '-out', path.join(dir, `${n}.crt`)], { stdio: 'ignore' });
    server = createServer({ cert: pem('server.crt'), key: pem('server.key'), ca: pem('client.crt'), requestCert: true, rejectUnauthorized: true }, async (req, res) => {
      let text = '';
      for await (const c of req) text += c;
      seen.push({ url: req.url, cn: (req.socket as any).getPeerCertificate().subject.CN, anon: req.headers['x-anon-key'], body: JSON.parse(text) });
      res.end(JSON.stringify(reply));
    });
    await new Promise<void>((r) => server.listen(0, r));
    base = `https://localhost:${(server.address() as AddressInfo).port}`;
  }, 30_000);
  afterAll(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true }); });
  beforeEach(() => { seen = []; });
  const toss = (over = {}) => createToss({ cert: pem('client.crt'), key: pem('client.key'), ca: pem('server.crt'), base, templateCode: 'subway-alarm-arrive', ...over });

  it('인증서로 접속해 규격대로 보낸다', async () => {
    reply = { resultType: 'SUCCESS', success: { sentPushCount: 1 } };
    await toss().push('anon', '강남');
    expect(seen).toEqual([{ url: '/api-partner/v1/apps-in-toss/messenger/send-message', cn: 'subway-alarm', anon: 'anon', body: { templateSetCode: 'subway-alarm-arrive', context: { station: '강남' } } }]);
  });
  it('출시 전에는 테스트 발송을 쓴다', async () => {
    reply = { resultType: 'SUCCESS', success: { sentPushCount: 1 } };
    await toss({ deploymentId: 'dep' }).push('anon', '강남');
    expect(seen[0]).toMatchObject({ url: '/api-partner/v1/apps-in-toss/messenger/send-test-message', body: { deploymentId: 'dep' } });
  });
  it('인증 코드를 식별키로 바꾼다', async () => {
    reply = { resultType: 'SUCCESS', success: { anonKey: 'A' } };
    expect(await toss().exchange('c')).toBe('A');
    expect(seen[0]).toMatchObject({ url: '/api-partner/v1/apps-in-toss/users/anon-key/exchange', body: { code: 'c' } });
  });
  it('HTTP 200으로 온 오류와 푸시 0건을 실패로 본다', async () => {
    reply = { resultType: 'FAIL', error: { errorCode: '5004', reason: '승인 전' } };
    await expect(toss().push('a', '강남')).rejects.toThrow('5004');
    reply = { resultType: 'SUCCESS', success: { sentPushCount: 0, sentInboxCount: 1 } };
    await expect(toss().push('a', '강남')).rejects.toThrow('발송되지');
  });
  it('설정이 빠지면 꺼진 상태다', () => {
    expect(messengerFromEnv({}).mode).toBe('off');
    expect(messengerFromEnv({ TOSS_CERT_PATH: 'x', TOSS_KEY_PATH: 'y' }).mode).toBe('off');
  });
});
