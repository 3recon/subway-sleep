import type { Train } from '../shared/engine.ts';
import { LOOP_TERMINAL } from '../shared/lines.ts';
import { SEED, seedId, type Updn } from '../shared/network.ts';

const SPACING = 3;
const GAP = 4; // 종착 후 다시 출발할 때까지 쉬는 역 수

/** 개발용 모의 열차(SEED 노선). 2호선은 성수역을 지날 때마다 열차번호 앞자리가 바뀐다. */
export function simulate(line: string, now: number, sec: number): Train[] {
  const seed = SEED.find((s) => s.line === line);
  if (!seed) return [];
  const ids = seed.names.map((_, i) => seedId(line, seed.first + i));
  const L = ids.length;
  const out: Train[] = [];
  const t = now / 1000 / sec;
  for (const u of [0, 1] as Updn[]) {
    const order = (u === 0) === seed.upAscending ? ids : [...ids].reverse();
    const cycle = seed.loop ? L : L + GAP;
    for (let k = 0; k < Math.floor(cycle / SPACING); k++) {
      const pos = t + k * SPACING;
      const whole = Math.floor(pos);
      const frac = pos - whole;
      // 도착(0) → 출발(0.25) → 다음 역 진입(0.9)
      const [status, step, eventAt] = frac < 0.25 ? [1, 0, 0] : frac < 0.9 ? [2, 0, 0.25] : [0, 1, 0.9];
      const at = whole + step;
      let index: number, trainNo: string, terminal: string;
      if (seed.loop) {
        const start = order.indexOf(LOOP_TERMINAL);
        index = (((at + start) % L) + L) % L;
        const lap = Math.floor(at / L); // 성수를 지날 때 바뀐다
        trainNo = `${2 + (((lap % 7) + 7) % 7)}${5 - u}${String(k).padStart(2, '0')}`;
        terminal = LOOP_TERMINAL;
      } else {
        const trip = Math.floor(at / cycle);
        index = at - trip * cycle;
        if (index >= L || (index === L - 1 && status === 2)) continue; // 차고에 들어감
        trainNo = `${seed.line.slice(-1)}${u}${String(k).padStart(2, '0')}${((trip % 10) + 10) % 10}`;
        terminal = order[L - 1];
      }
      out.push({
        trainNo, line, station: order[index], updn: u, status,
        receivedAt: now - (frac - eventAt) * sec * 1000, terminal, express: false,
      });
    }
  }
  return out;
}
