import { BellRing, Check, MapPin, Smartphone, VolumeX } from 'lucide-react';
import { useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Slider } from '@/components/ui/slider';
import { isUnlocked } from '@/lib/alarm';
import type { PushState } from '@/lib/push';
import type { useRide } from '@/lib/useRide';
import { lastLeg, legOf, lenOf, nameAt, secondsLeft, type Tracker } from '../../shared/engine.ts';
import type { Leg } from '../../shared/route.ts';
import { LINES } from '../../shared/lines.ts';

const LINES_NAME = (line: string) => LINES[line]?.name ?? line;
/** 받침이 있으면 '으로', 없거나 ㄹ이면 '로' */
const ro = (word: string) => {
  const c = word.charCodeAt(word.length - 1) - 0xac00;
  return c >= 0 && c <= 11171 && c % 28 !== 0 && c % 28 !== 8 ? '으로' : '로';
};
import { useLiveTrains } from '@/lib/live';
import { clock, planTimes, WALK_SEC } from '../../shared/eta.ts';
import { LineBadge } from './LineBadge';
import { WhereAmI } from './WhereAmI';

type RideState = ReturnType<typeof useRide>;

/** 구간마다 노선 색으로 칠한 진행 막대. 구간 시작에 노선 표시를 단다. */
function JourneyBar({ legs, leg, progress }: { legs: Leg[]; leg: number; progress: number | null }) {
  return (
    <div className="mt-4 flex items-end gap-1" aria-hidden>
      {legs.map((l, j) => {
        const len = lenOf(l);
        const done = j < leg ? 1 : j > leg || progress === null ? 0 : Math.max(0, Math.min(1, progress / len));
        const color = LINES[l.line]?.color ?? 'var(--primary)';
        return (
          <div key={j} className="flex min-w-fit flex-col gap-1.5" style={{ flexGrow: len, flexBasis: 0 }}>
            <LineBadge line={l.line} className="self-start" />
            <div className="h-2.5 overflow-hidden rounded-full" style={{ backgroundColor: `color-mix(in oklab, ${color} 28%, transparent)` }}>
              <div className="h-full rounded-full transition-[width] duration-1000 ease-linear" style={{ width: `${done * 100}%`, backgroundColor: color }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
const SOURCE = { live: '실시간 추적 중', estimated: '시간으로 추정 중', searching: '열차 찾는 중' };

const SCREEN_ON = '이 화면을 켜 두세요. 화면을 끄거나 다른 앱으로 가면 알람이 울리지 않아요.';
const PUSH_TEXT: Record<PushState, string> = {
  on: '화면을 꺼도 푸시로 깨워 드려요. 무음 모드와 방해 금지를 꺼 두면 더 확실해요.',
  'dry-run': `푸시 시험 모드라 실제 알림은 오지 않아요. ${SCREEN_ON}`,
  connecting: '푸시를 연결하고 있어요. 잠시만 화면을 켜 두세요.',
  denied: `알림을 허용하지 않았어요. ${SCREEN_ON}`,
  error: `푸시에 연결하지 못했어요. ${SCREEN_ON}`,
  off: SCREEN_ON,
};

function PushNotice({ state, onRetry }: { state: PushState; onRetry: () => void }) {
  const Icon = state === 'on' ? BellRing : Smartphone;
  return (
    <div className="mt-4">
      <p role="status" className="flex items-start gap-2 text-[15px] text-muted-foreground">
        <Icon aria-hidden className={`mt-0.5 size-5 shrink-0 ${state === 'on' ? 'text-primary' : ''}`} />{PUSH_TEXT[state]}
      </p>
      {(state === 'denied' || state === 'error') && (
        <Button variant="secondary" className="mt-3 h-11 rounded-xl px-4" onClick={onRetry}>{state === 'denied' ? '알림 켜기' : '다시 연결하기'}</Button>
      )}
    </div>
  );
}

function where(leg: Leg, p: number) {
  const s = Math.round(p * 2) / 2;
  if (s < 0) return `${nameAt(leg, 0)}까지 ${Math.ceil(-s)}역`;
  return Number.isInteger(s) ? `${nameAt(leg, s)}역` : `${nameAt(leg, Math.floor(s))} → ${nameAt(leg, Math.ceil(s))}`;
}

function AlarmScreen({ station, arrived, transfer, onDismiss }: { station: string; arrived: boolean; transfer: Leg | null; onDismiss: () => void }) {
  const change = transfer && <>{transfer.names[1]} 방면 <LineBadge line={transfer.line} className="mx-0.5 align-middle" /> 열차로 갈아타세요.</>;
  const [v, setV] = useState(0);
  const label = arrived && !transfer ? '밀어서 알람 끝내기' : '밀어서 알람 끄기';
  const tapped = useRef(false); // 잠결에 끝을 톡 누르는 것으로는 꺼지지 않게 한다
  return (
    <div role="alertdialog" aria-label="하차 알람" className="alarm-flash fixed inset-0 z-100 flex flex-col bg-alarm px-6 pt-24 text-alarm-foreground">
      <p className="text-2xl font-semibold">{arrived ? (transfer ? '지금 내려서 갈아타요' : '지금 내려요') : '일어날 시간이에요'}</p>
      <p className="mt-2 text-6xl leading-tight font-black tracking-tight">{station}</p>
      <p className="mt-4 text-xl">{arrived ? '도착했어요. 문이 열리면 내려 주세요.' : `곧 도착해요. ${transfer ? '갈아탈' : '내릴'} 준비를 해 주세요.`}</p>
      {change && <p className="mt-2 text-xl font-semibold">{change}</p>}
      <div className="relative mt-auto mb-[calc(2.5rem+env(safe-area-inset-bottom))]">
        <span aria-hidden className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center pl-12 text-lg font-bold text-white" style={{ opacity: 1 - v / 60 }}>
          {label}
        </span>
        <Slider aria-label={label} value={[v]} onValueChange={(x, e) => {
            const next = Array.isArray(x) ? x[0] : x;
            if (e.reason === 'track-press' && next - v > 15) tapped.current = true;
            if (!tapped.current) setV(next);
          }}
          onValueCommitted={(x) => {
            if (!tapped.current && (Array.isArray(x) ? x[0] : x) >= 85) return onDismiss();
            tapped.current = false;
            setV(0);
          }}
          className="[&_[data-slot=slider-range]]:bg-transparent [&_[data-slot=slider-thumb]]:z-20 [&_[data-slot=slider-thumb]]:size-18 [&_[data-slot=slider-thumb]]:border-6 [&_[data-slot=slider-thumb]]:border-alarm-foreground [&_[data-slot=slider-track]]:h-18! [&_[data-slot=slider-track]]:bg-alarm-foreground" />
      </div>
    </div>
  );
}

export function Ride({ ride, tracker }: { ride: RideState; tracker: Tracker }) {
  const [choosing, setChoosing] = useState(false);
  const [locating, setLocating] = useState(false);
  const { progress, left, leftSec } = ride;
  const leg = legOf(tracker);
  const legs = tracker.trip.legs;
  const final = legs[legs.length - 1];
  const dest = nameAt(final, lenOf(final));
  const len = lenOf(leg);
  const stop = nameAt(leg, len);
  const next = lastLeg(tracker) ? null : legs[tracker.leg + 1];
  const boarding = progress !== null && progress < 0.1;
  const stops = left === null ? null : Math.max(0, Math.ceil(left - 0.1));
  const minutes = (sec: number) => Math.max(1, Math.round(sec / 60));

  // 지금 열차 위치로 남은 구간의 탑승·도착 시각을 계산한다.
  const now = Date.now();
  const trains = useLiveTrains(legs.slice(tracker.leg).map((l) => l.line));
  const rest = legs.slice(tracker.leg + 1);
  const legArrive = progress !== null && leftSec !== null ? now + leftSec * 1000 : null;
  const plan = trains && (legArrive === null
    ? planTimes(legs.slice(tracker.leg), trains, now)
    : planTimes(rest, trains, now, legArrive + WALK_SEC * 1000));
  const finalArrive = plan && (rest.length || legArrive === null ? plan.arrive : legArrive);
  /** 구간마다 탑승·도착 예정 시각(지난 구간은 null) */
  const times = legs.map((_, j): { board: number | null; arrive: number; live: boolean } | null => {
    if (j < tracker.leg || !plan && j !== tracker.leg) return null;
    if (j === tracker.leg) {
      // 아직 타기 전이면 출발역에 들어오는 시각도 보여 준다.
      if (legArrive !== null) return { board: progress! < 0.1 ? legArrive - secondsLeft(leg, 0) * 1000 : null, arrive: legArrive, live: tracker.source === 'live' };
      const t = plan?.legs[0];
      return t ? { board: t.board, arrive: t.arrive, live: t.live } : null;
    }
    return plan!.legs[j - tracker.leg - (legArrive === null ? 0 : 1)] ?? null;
  });

  // 환승역 도착 알람은 다음 구간으로 넘어간 뒤에도 그 역 이름으로 보여 준다.
  const ringingLegIndex = ride.ringingLeg ?? tracker.leg;
  const ringingStop = nameAt(legs[ringingLegIndex], lenOf(legs[ringingLegIndex]));
  const ringingNext = legs[ringingLegIndex + 1] ?? null;

  let headline: string, sub: string;
  if (progress === null || left === null) {
    headline = tracker.leg ? '갈아탈 열차를 찾고 있어요' : '열차를 찾고 있어요';
    sub = `${nameAt(leg, 0)}역 ${LINES_NAME(leg.line)} ${leg.names[1]} 방면 열차를 확인하고 있어요.`;
  } else if (boarding) {
    headline = progress > -0.3 ? '열차가 들어와요' : `${minutes(leftSec! - secondsLeft(leg, 0))}분 뒤 열차가 와요`;
    sub = `${nameAt(leg, 0)}역에서 ${LINES_NAME(leg.line)} ${leg.names[1]} 방면을 타세요.`;
  } else if (left <= 0.15) {
    headline = next ? '갈아탈 역이에요' : '도착했어요';
    sub = next ? `${stop}역에서 내려 ${LINES_NAME(next.line)}${ro(LINES_NAME(next.line))} 갈아타요.` : `${stop}역이에요.`;
  } else {
    headline = `${stops}역 남았어요`;
    sub = next ? `약 ${minutes(leftSec!)}분 뒤 ${stop}역에서 ${LINES_NAME(next.line)}${ro(LINES_NAME(next.line))} 갈아타요.` : `약 ${minutes(leftSec!)}분 뒤 ${stop}역에 도착해요.`;
  }

  return (
    <div className="dark min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pt-8 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <div className="flex gap-2">
          <Badge variant="secondary" className="h-7 gap-1.5 px-3 text-sm">
            <span aria-hidden className={`size-2 rounded-full ${tracker.source === 'live' ? 'bg-primary' : 'bg-alarm'}`} />{SOURCE[tracker.source]}
          </Badge>
          {ride.simulated && <Badge variant="outline" className="h-7 px-3 text-sm">모의 데이터</Badge>}
        </div>

        <h1 className="mt-8 text-[40px] leading-tight font-bold tracking-tight tabular-nums">{headline}</h1>
        <p className="mt-2 text-lg text-muted-foreground">{sub}</p>

        <section aria-label="여정" className="mt-8 rounded-2xl bg-card p-4">
          <div className="flex items-baseline justify-between gap-3">
            <p className="text-lg font-bold">{dest} 도착</p>
            {(finalArrive ?? legArrive) && <p className="text-lg font-bold tabular-nums">{clock((finalArrive ?? legArrive)!)}</p>}
          </div>
          <JourneyBar legs={legs} leg={tracker.leg} progress={progress} />
          <ol className="mt-4 flex flex-col gap-1">
            {legs.map((l, j) => {
              const t = times[j];
              const isNow = j === tracker.leg;
              const past = j < tracker.leg;
              return (
                <li key={j}>
                  {j > 0 && (
                    <p className="flex items-center gap-1.5 py-1.5 pl-9 text-sm font-medium text-muted-foreground">
                      <BellRing aria-hidden className="size-4 text-alarm" />{l.names[0]}에서 갈아타기
                    </p>
                  )}
                  <div className={`flex items-start gap-3 rounded-xl py-1 ${past ? 'opacity-45' : ''}`}>
                    <LineBadge line={l.line} className="mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <p className={`text-base ${isNow ? 'font-bold' : 'font-semibold'}`}>
                        {l.names[0]} → {l.names[l.names.length - 1]}
                        {isNow && <span className="ml-1.5 rounded-md bg-primary/15 px-1.5 py-0.5 align-middle text-xs font-semibold text-primary">지금</span>}
                      </p>
                      <p className="text-sm text-muted-foreground tabular-nums">
                        {past ? '지났어요' : `${l.names[1]} 방면 · ${lenOf(l)}개 역`}
                      </p>
                      {!past && t && (
                        <p className={`text-sm tabular-nums ${isNow ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>
                          {t.board ? `${clock(t.board)} 타고 → ` : ''}{clock(t.arrive)} 도착
                        </p>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
            <li className="flex items-center gap-1.5 pt-1.5 pl-9 text-sm font-medium text-muted-foreground">
              <BellRing aria-hidden className="size-4 text-alarm" />{dest}에서 내리기
            </li>
          </ol>
          <p className="mt-3 flex items-center gap-1.5 border-t border-border pt-3 text-sm text-muted-foreground">
            <BellRing aria-hidden className="size-4 text-alarm" />표시한 역 {tracker.trip.lead}역 전부터 깨워 드려요
          </p>
        </section>

        <div className="mt-3 flex items-center justify-between gap-3 rounded-2xl bg-card p-4">
          <div>
            <p className="text-sm text-muted-foreground">{tracker.trainNo ? `${tracker.trainNo} 열차 위치` : '내 열차'}</p>
            <p className="mt-0.5 text-lg font-semibold">{progress === null ? '아직 못 찾았어요' : tracker.trainNo ? where(leg, Math.min(progress, len)) : '시간으로 계산하고 있어요'}</p>
          </div>
          {progress === null
            ? <Button variant="secondary" className="h-11 rounded-xl px-4" onClick={ride.boarded}>탔어요</Button>
            : <Button variant="secondary" className="h-11 rounded-xl px-4" onClick={() => setChoosing(true)}>열차 바꾸기</Button>}
        </div>
        <Button variant="secondary" size="xl" className="mt-3 w-full justify-start" onClick={() => setLocating(true)}>
          <MapPin aria-hidden className="size-5" />지금 어디예요? 위치 알려 주기
        </Button>

        {!isUnlocked() && (
          <p role="alert" className="mt-4 flex items-center gap-2 rounded-2xl bg-alarm p-4 text-base font-semibold text-alarm-foreground">
            <VolumeX aria-hidden className="size-5 shrink-0" />소리가 꺼져 있어요. 화면을 한 번 눌러 주세요.
          </p>
        )}
        <PushNotice state={ride.push.state} onRetry={ride.push.connect} />

        <Button variant="secondary" size="xl" className="mt-auto w-full" onClick={ride.finish}>알람 끝내기</Button>
      </div>

      <Drawer open={choosing} onOpenChange={setChoosing} showSwipeHandle>
        <DrawerContent className="dark">
          <DrawerHeader className="px-5 pt-4"><DrawerTitle className="text-left text-xl font-bold">어떤 열차에 탔나요?</DrawerTitle></DrawerHeader>
          <ul className="max-h-[50dvh] overflow-y-auto px-2 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            {ride.options.slice(0, 5).map((c) => (
              <li key={c.train.trainNo}>
                <button type="button" onClick={() => { ride.choose(c); setChoosing(false); }}
                  className="flex min-h-15 w-full items-center justify-between rounded-xl px-3 text-left text-base outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
                  <span><b className="font-semibold">{where(leg, c.progress)}</b><span className="ml-2 text-muted-foreground">{c.train.trainNo} 열차{c.train.express && ' · 급행'}</span></span>
                  {c.train.trainNo === tracker.trainNo && <Check aria-label="지금 선택한 열차" className="size-5 text-primary" />}
                </button>
              </li>
            ))}
            {ride.options.length === 0 && <li className="px-3 py-8 text-center text-base text-muted-foreground">근처에 다른 열차가 없어요.</li>}
          </ul>
        </DrawerContent>
      </Drawer>

      <WhereAmI open={locating} onOpenChange={setLocating} legs={legs} fromLeg={tracker.leg}
        current={tracker.mode === 'onboard' ? progress : null} onPlace={ride.place} />

      {ride.ringing && <AlarmScreen key={ride.ringing} station={ringingStop} arrived={ride.ringing === 'arrive'} transfer={ringingNext} onDismiss={ride.dismiss} />}
    </div>
  );
}
