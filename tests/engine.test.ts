import { describe, expect, it } from 'vitest';
import { fixDirections, learn, learnPredicted, trainsFromArrivals } from '../server/trains.ts';
import { simulate } from '../server/sim.ts';
import {
  candidates, lastLeg, legOf, lenOf, move, nameAt, nextLeg, parseTrains, progressNow, secondsLeft, settle, stageOf, start, update,
  type Stage, type Train, type Tracker, type Trip,
} from '../shared/engine.ts';
import { addArrivals, connect, empty, SEED, seedId, seedNetwork, segKey } from '../shared/network.ts';
import { findRoute, makeLeg, stationKey } from '../shared/route.ts';

const SEC = 15;
const net = seedNetwork(SEC);
const T0 = Date.parse('2026-12-08T08:00:00+09:00');
const id2 = (code: number) => seedId('1002', code);
const trip = (from: string, to: string, over: Partial<Trip> = {}, via: string[] = []): Trip =>
  ({ legs: findRoute(net, from, to, via)!.legs, mode: 'waiting', startedAt: T0, lead: 1, ...over });
const train = (over: Partial<Train>): Train =>
  ({ trainNo: '2001', line: '1002', station: id2(222), updn: 0, status: 1, receivedAt: T0, terminal: '1002000211', express: false, ...over });
const summary = (from: string, to: string, via: string[] = [], mode: 'fast' | 'few' = 'fast') =>
  findRoute(net, from, to, via, mode)?.legs.map((l) => `${l.line.slice(-1)}:${l.names[0]}>${l.names[l.names.length - 1]}`).join(' ');

describe('실시간 도착정보로 노선도 만들기', () => {
  const rows: Record<string, string>[] = [
    { subwayId: '1004', updnLine: '상행', statnFid: '1004000433', statnTid: '1004000431', statnId: '1004000432', statnNm: '총신대입구(이수)', statnList: '1004000432,1007000736' },
    { subwayId: '1007', updnLine: '하행', statnFid: '1007000735', statnTid: '1007000737', statnId: '1007000736', statnNm: '총신대입구(이수)', statnList: '1004000432,1007000736' },
    { subwayId: '1002', updnLine: '내선', statnFid: '1002000221', statnTid: '1002000223', statnId: '1002000222', statnNm: '강남', statnList: '1002000222' },
    { subwayId: '9999', updnLine: '상행', statnFid: '1', statnTid: '2', statnId: '3', statnNm: '모르는 노선', statnList: '' },
  ];
  it('역, 방향별 이웃, 환승을 모은다', () => {
    const n = empty();
    expect(addArrivals(n, rows, T0)).toBe(3);
    expect(n.stations['1004000432'].name).toBe('총신대입구(이수)');
    expect(n.next[0]['1004000432']).toEqual(['1004000431']);
    expect(n.next[1]['1004000432']).toEqual(['1004000433']); // 반대 방향도 이어진다
    expect(n.next[0]['1002000222']).toEqual(['1002000223']); // 내선 = 0
    expect(n.groups['1007000736']).toBe(n.groups['1004000432']);
    expect(addArrivals(n, rows, T0 + 1)).toBe(0); // 다시 받아도 중복 없음
    expect(n.next[0]['1004000432']).toHaveLength(1);
  });

  it('위치 정보를 노선 구분 없이 읽는다', () => {
    const [t] = parseTrains([{ subwayId: '1003', statnId: '1003000319', trainNo: '3342', recptnDt: '2026-12-09 20:17:36', updnLine: '0', statnTid: '1003000309', trainSttus: '2', directAt: '1' }]);
    expect(t).toMatchObject({ line: '1003', station: '1003000319', updn: 0, status: 2, terminal: '1003000309', express: true });
    expect(t.receivedAt).toBe(Date.parse('2026-12-09T20:17:36+09:00'));
  });
});

describe('최단 경로', () => {
  it('표기만 다른 같은 역은 하나로, 이름만 같은 먼 역은 따로 본다', () => {
    const key = (name: string, line = '1001') => stationKey({ id: '', name, line });
    expect(key('서울')).toBe('서울역');
    expect(key('서울역', '1032')).toBe('서울역');
    expect(key('올림픽공원(한국체대)', '1005')).toBe(key('올림픽공원', '1009'));
    expect(key('신촌(경의중앙선)', '1063')).not.toBe(key('신촌', '1002'));
    expect(key('양평', '1005')).not.toBe(key('양평', '1063'));
    expect(key('총신대입구(이수)', '1004')).toBe(key('총신대입구(이수)', '1007'));
  });

  it('갈아타는 길을 찾는다', () => {
    expect(summary('강남', '종로3가')).toBe('2:강남>교대 3:교대>종로3가');
    expect(summary('강남', '사당')).toBe('2:강남>사당');
    expect(summary('노원', '오금')).toBe('4:노원>충무로 3:충무로>오금');
    expect(summary('혜화', '신촌')).toBe('4:혜화>동대문역사문화공원 2:동대문역사문화공원>신촌');
  });

  it('경유역을 거쳐 가고, 역 이름이 틀리면 null', () => {
    expect(summary('강남', '종로3가', ['을지로3가'])).toBe('2:강남>을지로3가 3:을지로3가>종로3가');
    expect(summary('강남', '종로3가', ['사당', '충무로'])).toBe('2:강남>사당 4:사당>충무로 3:충무로>종로3가');
    expect(findRoute(net, '강남', '없는역')).toBeNull();
    expect(findRoute(net, '강남', '강남')).toBeNull();
  });

  it('2호선은 짧은 방향으로 돌고, 구간 정보를 채운다', () => {
    const r = findRoute(net, '충정로', '을지로입구')!;
    expect(r.legs[0].path).toEqual([id2(243), id2(201), id2(202)]);
    expect(r.legs[0].times).toEqual([SEC, SEC]);
    expect(r.legs[0].before[id2(242)]).toBe(1);
    expect(r.seconds).toBe(2 * SEC);
  });

  it('덜 갈아타는 길은 시간이 더 걸려도 환승을 줄인다', () => {
    const slow = seedNetwork(SEC);
    // 3호선이 많이 늦어지면 빠른 길은 4호선으로 돌아간다.
    for (const k of Object.keys(slow.next[0])) if (k.startsWith('1003')) for (const b of slow.next[0][k]) slow.seconds[segKey(k, b)] = 200;
    const fast = findRoute(slow, '노원', '오금', [], 'fast')!;
    const few = findRoute(slow, '노원', '오금', [], 'few')!;
    expect(fast.transfers).toBeGreaterThan(few.transfers);
    expect(few.transfers).toBe(1);
  });

  it('실제로 잰 구간 시간이 길을 바꾼다', () => {
    const jam = seedNetwork(SEC);
    for (let c = 223; c < 226; c++) jam.seconds[segKey(id2(c), id2(c + 1))] = 900; // 교대~사당 지연
    expect(findRoute(net, '강남', '남태령')!.legs[0].names.at(-1)).toBe('사당');
    expect(findRoute(jam, '강남', '남태령')!.legs.map((l) => l.line)).not.toEqual(['1002', '1004']);
  });

  it('2호선 본선과 지선 사이는 열차를 바꾼다', () => {
    const n = seedNetwork(SEC);
    const branch = '1002002341';
    n.stations[branch] = { id: branch, name: '도림천', line: '1002' };
    connect(n, 1, id2(234), branch);
    const r = findRoute(n, '문래', '도림천')!;
    expect(r.legs.map((l) => l.names.join('>'))).toEqual(['문래>신도림', '신도림>도림천']);
  });
});

describe('열차 맞추기', () => {
  it('타는 역으로 오는 다음 열차를 고르고, 종착이 앞이면 제외한다', () => {
    const t = start(trip('강남', '사당'));
    const trains = [
      train({ trainNo: 'A', station: id2(220), status: 1 }), // 2역 앞
      train({ trainNo: 'B', station: id2(221), status: 1, terminal: id2(224) }), // 서초까지만
      train({ trainNo: 'C', station: id2(221), status: 1, updn: 1 }), // 반대 방향
      train({ trainNo: 'D', station: id2(221), status: 1, express: true }),
    ];
    expect(candidates(trains, t, T0).map((c) => c.train.trainNo)).toEqual(['D', 'A']);
    expect(update(t, trains, T0)).toMatchObject({ trainNo: 'A', progress: -2, source: 'live' });
  });

  it('수신 후 흐른 시간만큼 앞으로 보정하고, 구간마다 다른 시간을 쓴다', () => {
    const leg = makeLeg({ ...net, seconds: { [segKey(id2(222), id2(223))]: 60 } }, 0, [id2(222), id2(223), id2(224)]);
    // 재지 않은 구간은 같은 노선에서 잰 평균을 쓴다.
    expect(leg.times).toEqual([60, 60]);
    const mixed = { ...leg, times: [60, SEC] };
    expect(move(mixed, 0, 30)).toBeCloseTo(0.5);
    expect(move(mixed, 0, 60 + 7.5)).toBeCloseTo(1.5);
    expect(secondsLeft(mixed, 0.5)).toBeCloseTo(30 + SEC);
  });

  it('열차번호가 바뀌어도 같은 열차를 따라가고, 정보가 끊기면 시간으로 간다', () => {
    let t = update(start(trip('강남', '사당')), [train({ trainNo: '2503', station: id2(221) })], T0);
    expect(t.trainNo).toBe('2503');
    t = update(t, [train({ trainNo: '3503', station: id2(222), receivedAt: T0 + SEC * 1000 })], T0 + SEC * 1000);
    expect(t).toMatchObject({ trainNo: '3503', source: 'live' });
    t = update(t, null, T0 + 2 * SEC * 1000);
    expect(t.source).toBe('estimated');
    expect(progressNow(t, T0 + 4 * SEC * 1000)).toBeCloseTo(3, 1);
  });

  it('위치가 드문드문 갱신돼 여러 역을 건너뛰면 걸린 시간을 구간마다 나눠 넣고, 급행은 재지 않는다', () => {
    const n = seedNetwork(SEC);
    learn(n, [train({ trainNo: 'S1', station: id2(210), status: 1, receivedAt: T0 })], T0);
    learn(n, [train({ trainNo: 'S1', station: id2(213), status: 1, receivedAt: T0 + 300_000 })], T0 + 300_000);
    expect([segKey(id2(210), id2(211)), segKey(id2(211), id2(212)), segKey(id2(212), id2(213))].map((k) => n.seconds[k])).toEqual([100, 100, 100]);
    learn(n, [train({ trainNo: 'E1', station: id2(230), status: 1, receivedAt: T0, express: true })], T0);
    learn(n, [train({ trainNo: 'E1', station: id2(231), status: 1, receivedAt: T0 + 60_000, express: true })], T0 + 60_000);
    expect(n.seconds[segKey(id2(230), id2(231))]).toBeUndefined();
  });

  it('배운 구간 시간을 열차 움직임으로 갱신하고, 튀는 값은 중앙값으로 걸러 낸다', () => {
    const n = seedNetwork(SEC);
    const k = segKey(id2(222), id2(223));
    const pass = (no: string, at: number, dt: number) => {
      learn(n, [train({ trainNo: no, station: id2(222), status: 1, receivedAt: at })], at);
      learn(n, [train({ trainNo: no, station: id2(223), status: 1, receivedAt: at + dt * 1000 })], at + dt * 1000);
    };
    pass('L1', T0, 100);
    expect(n.seconds[k]).toBe(100);
    pass('L2', T0, 90);
    pass('L3', T0, 30); // 한 번 튐
    expect(n.seconds[k]).toBe(90);
    pass('L4', T0, 95);
    expect(n.seconds[k]).toBe(93);
    learn(n, [train({ trainNo: 'L1', station: id2(224), status: 1, receivedAt: T0 + 5_000_000 })], T0 + 5_000_000); // 너무 길면 버린다
    expect(n.seconds[segKey(id2(223), id2(224))]).toBeUndefined();
  });
});

/** 앱처럼 2초마다 모의 열차로 갱신하고, 알람을 끄며 끝까지 간다. */
function ride(tr: Trip, until = 200) {
  let t: Tracker = start(tr);
  const events: { leg: number; stage: Stage; at: number }[] = [];
  let acked = 0;
  for (let now = T0; now < T0 + until * SEC * 1000; now += 2000) {
    t = settle(update(t, simulate(legOf(t).line, now, SEC), now), now);
    const stage = stageOf(t, now);
    const rank = ['none', 'soft', 'strong', 'arrive'].indexOf(stage);
    if (rank > acked) { events.push({ leg: t.leg, stage, at: now }); acked = rank; }
    if (stage === 'arrive') {
      if (lastLeg(t)) return { events, t };
      t = nextLeg(t, now);
      acked = 0;
    }
  }
  return { events, t };
}

describe('모의 열차로 끝까지', () => {
  it('환승 길: 환승역과 도착역에서 각각 깨운다', () => {
    const { events, t } = ride(trip('강남', '종로3가'));
    expect(events.filter((e) => e.stage === 'arrive').map((e) => e.leg)).toEqual([0, 1]);
    expect(nameAt(legOf(t), lenOf(legOf(t)))).toBe('종로3가');
    expect(events.find((e) => e.leg === 1 && e.stage === 'soft')).toBeTruthy();
  });

  it('이미 탄 채로 시작해도 깨운다', () => {
    const { events } = ride(trip('신촌', '혜화', { mode: 'onboard' }));
    expect(events.filter((e) => e.stage === 'arrive')).toHaveLength(2);
  });

  const pairs: [string, string][] = [];
  for (const s of SEED) for (const d of [3, 7, 12]) pairs.push([s.names[2], s.names[(2 + d) % s.names.length]]);
  pairs.push(['노원', '오금'], ['오금', '노원'], ['충정로', '삼성'], ['남태령', '을지로입구']);
  it.each(pairs)('%s → %s 도착 전에 1역 전 알람이 먼저 울린다', (from, to) => {
    const tr = trip(from, to);
    const { events } = ride(tr);
    expect(events.filter((e) => e.stage === 'arrive')).toHaveLength(tr.legs.length);
    for (let i = 0; i < tr.legs.length; i++) {
      const strong = events.find((e) => e.leg === i && e.stage === 'strong');
      const arrive = events.find((e) => e.leg === i && e.stage === 'arrive')!;
      if (lenOf(tr.legs[i]) > 1) expect(strong!.at).toBeLessThan(arrive.at);
    }
  });
});

describe('일괄 도착정보로 처음부터 구간 시간 채우기', () => {
  const row = (over: Record<string, string>) => ({ subwayId: '1002', btrainNo: '2001', updnLine: '내선', statnId: id2(222), arvlCd: '99', barvlDt: '0', recptnDt: '2026-12-08 08:00:00', bstatnId: '1002000211', btrainSttus: '일반', ...over });
  it('같은 열차의 이웃 역 도착 예정 시간 차이로 예측 구간 시간을 만든다', () => {
    const n = seedNetwork(SEC);
    learnPredicted(n, [row({ statnId: id2(222), barvlDt: '60' }), row({ statnId: id2(223), barvlDt: '150', recptnDt: '2026-12-08 08:00:10' }),
      row({ statnId: id2(225), barvlDt: '400' })]); // 이웃이 아닌 역은 무시
    expect(n.predicted[segKey(id2(222), id2(223))]).toBe(100);
    expect(Object.keys(n.predicted)).toHaveLength(1);
    // 잰 값이 없으면 예측값으로 길과 시간을 계산한다
    expect(makeLeg(n, 0, [id2(222), id2(223)]).times).toEqual([100]);
  });

  it('잰 값과 함께 있는 구간이 50개 이상이면 예측값을 그 비율로 보정한다', async () => {
    const { calibratePredicted, predictedOf } = await import('../shared/network.ts');
    const n = seedNetwork(SEC);
    const keys = Object.entries(n.next[0]).flatMap(([a, l]) => l.map((b) => segKey(a, b)));
    keys.slice(0, 49).forEach((k) => { n.predicted[k] = 100; n.seconds[k] = 90; });
    expect(calibratePredicted(n)).toBe(1); // 아직 적다
    keys.slice(0, 60).forEach((k) => { n.predicted[k] = 100; n.seconds[k] = 90; });
    n.predicted[keys[70]] = 200;
    expect(calibratePredicted(n)).toBeCloseTo(0.9);
    expect(predictedOf(n, keys[70])).toBe(180);
    expect(makeLeg(n, 0, [keys[70].split('>')[0], keys[70].split('>')[1]]).times).toEqual([180]);
  });

  it('위치 정보의 상·하행 번호가 노선도와 반대인 노선은 실제 움직임을 보고 뒤집고, 순환선은 그대로 둔다', () => {
    const n = seedNetwork(SEC);
    const ids = Object.keys(n.stations).filter((i) => n.stations[i].line === '1003').sort();
    const fwd = (n.next[0][ids[5]] ?? []).includes(ids[6]) ? 0 : 1; // ids 순서로 가는 방향 번호
    const wrong = (step: number) => ids.slice(3, 10).map((_, i) => train({ trainNo: `W${i}`, line: '1003', station: ids[3 + i + step], updn: (1 - fwd) as 0 | 1 }));
    fixDirections(n, '1003', wrong(0));
    const fixed = fixDirections(n, '1003', wrong(1)); // 모두 ids 순서로 한 역씩 움직임
    expect(n.flipped?.['1003']).toBe(true);
    expect(fixed.every((t) => t.updn === fwd)).toBe(true);

    // 2호선: 방향 번호대로 움직이면 종착역(성수)과 상관없이 그대로
    const loop = (step: number) => [220, 225, 230, 235, 205, 210, 215].map((c, i) => train({ trainNo: `L${i}`, station: id2(c + step), updn: 0, terminal: '1002000211' }));
    fixDirections(n, '1002', loop(0));
    expect(fixDirections(n, '1002', loop(1))).toEqual(loop(1));
    expect(n.flipped?.['1002']).toBeFalsy();
  });

  it('지금 역에 있는 열차만 위치로 쓴다', () => {
    const t = trainsFromArrivals([row({ arvlCd: '1' }), row({ arvlCd: '1', statnId: id2(223) }), row({ btrainNo: '2002', arvlCd: '5' }), row({ btrainNo: '2003', arvlCd: '2', btrainSttus: '급행' })]);
    expect(t.map((x) => [x.trainNo, x.station, x.status, x.express])).toEqual([['2001', id2(222), 1, false], ['2003', id2(222), 2, true]]);
    expect(t[0].updn).toBe(0);
  });
});

describe('실시간 도착 시각', () => {
  it('출발역에 가장 먼저 오는 열차와, 환승역에 걸어간 뒤 오는 열차로 시각을 계산한다', async () => {
    const { nextTrain, planTimes, WALK_SEC } = await import('../shared/eta.ts');
    const r = findRoute(net, '강남', '사당')!;
    const leg = r.legs[0];
    const trains = [train({ trainNo: 'A', station: id2(220) }), train({ trainNo: 'B', station: id2(217) }), train({ trainNo: 'X', station: id2(221), express: true })];
    expect(nextTrain(leg, trains, T0)).toEqual({ at: T0 + 2 * SEC * 1000, trainNo: 'A' });
    // A가 오기 전에 역에 못 가면 B
    expect(nextTrain(leg, trains, T0, T0 + 4 * SEC * 1000)?.trainNo).toBe('B');

    const real = seedNetwork(122); // 실제와 비슷한 역간 시간
    const two = findRoute(real, '강남', '종로3가')!;
    const byLine = new Map([['1002', simulate('1002', T0, 122)], ['1003', simulate('1003', T0, 122)]]);
    const plan = planTimes(two.legs, byLine, T0);
    expect(plan.live).toBe(true);
    const [a, b] = plan.legs;
    expect(a.board).toBeGreaterThanOrEqual(T0 - 15_000);
    expect(a.arrive - a.board).toBe(122 * 1000);
    expect(b.board).toBeGreaterThanOrEqual(a.arrive + WALK_SEC * 1000 - 15_000);
    expect(plan.arrive).toBe(b.arrive);
    // 다음 노선 정보가 없으면 평균 대기로 추정
    expect(planTimes(two.legs, new Map([['1002', byLine.get('1002')!]]), T0).live).toBe(false);
  });
});

describe('지금 어디예요? (위치 알려 주기)', () => {
  const route = findRoute(net, '강남', '종로3가')!;
  const [first, second] = route.legs;
  const trip: Trip = { legs: route.legs, mode: 'waiting', startedAt: T0, lead: 1 };
  // 경로의 역마다 가짜 좌표: 위도를 1km씩 띄운다.
  const coords = Object.fromEntries(route.legs.flatMap((l) => l.path).map((id, i) => [id, [37.4 + i * 0.009, 127] as [number, number]]));

  it('GPS가 정확하고 경로의 역 근처면 그 역을, 지하(오차 큼)거나 멀면 null을 준다', async () => {
    const { distance, nearestStop, stopsFrom } = await import('../shared/locate.ts');
    expect(distance([37.5, 127], [37.5, 127.01])).toBeGreaterThan(870);
    expect(distance([37.5, 127], [37.5, 127.01])).toBeLessThan(900);
    // 환승역은 한 번만 나온다
    const stops = stopsFrom(route.legs, 0);
    expect(stops).toHaveLength(first.path.length + second.path.length - 1);
    const target = second.path[3];
    const [lat, lng] = coords[target];
    expect(nearestStop(route.legs, 0, coords, { lat: lat + 0.001, lng, accuracy: 30 })).toMatchObject({ leg: 1, index: 3, name: second.names[3] });
    expect(nearestStop(route.legs, 0, coords, { lat, lng, accuracy: 800 })).toBeNull();
    expect(nearestStop(route.legs, 0, coords, { lat, lng: lng + 0.05, accuracy: 20 })).toBeNull();
    // 이미 지난 구간의 역은 찾지 않는다
    expect(nearestStop(route.legs, 1, coords, { ...{ lat: coords[first.path[0]][0], lng }, accuracy: 20 })).toBeNull();
  });

  it('알려 준 역 근처의 열차를 찾아 따라가고, 없으면 그 역부터 시간으로 계산한다', async () => {
    const { placeAt } = await import('../shared/engine.ts');
    const s = start(trip);
    const at3 = train({ trainNo: '3301', line: '1003', updn: second.updn, station: second.path[3], terminal: '' });
    const at1 = train({ trainNo: '3299', line: '1003', updn: second.updn, station: second.path[1], terminal: '' });
    const placed = placeAt(s, 1, 3, [at1, at3], T0);
    expect(placed).toMatchObject({ leg: 1, mode: 'onboard', trainNo: '3301', source: 'live' });
    expect(placed.progress).toBeGreaterThanOrEqual(3);

    const alone = placeAt(s, 1, 3, null, T0);
    expect(alone).toMatchObject({ leg: 1, mode: 'onboard', trainNo: null, progress: 3, source: 'estimated', placedAt: T0 });
    // 나중에 열차 목록이 오면, 출발역 쪽 열차가 아니라 알려 준 역 근처 열차를 고른다
    expect(update(alone, [at1, at3], T0 + 1000).trainNo).toBe('3301');
    // 내리는 역을 고르면 바로 도착 알람
    expect(stageOf(placeAt(s, 1, lenOf(second), null, T0), T0)).toBe('arrive');
  });
});
