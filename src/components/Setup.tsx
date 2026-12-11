import { ArrowUpDown, Plus, Star, Volume2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import * as alarm from '@/lib/alarm';
import { specLabel, useLineStations, useNetwork, useRoute, useSavedRoutes, useStationNames, type RouteSpec } from '@/lib/network';
import { useLiveTrains, useNow } from '@/lib/live';
import { fetchPushConfig } from '@/lib/push';
import type { Trip } from '../../shared/engine.ts';
import { clock, planTimes } from '../../shared/eta.ts';
import type { Route } from '../../shared/route.ts';
import { Journey } from './Journey';
import { StationPicker } from './StationPicker';

const MAX_VIA = 3;
const minutes = (sec: number) => Math.max(1, Math.round(sec / 60));
const waitText = (ms: number) => (ms < 30_000 ? '곧 들어와요' : `${Math.round(ms / 60_000)}분 뒤`);

function Choice({ label, value, options, onChange }: { label: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
  return (
    <section>
      <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{label}</h2>
      <ToggleGroup aria-label={label} value={[value]} onValueChange={(v) => v[0] && onChange(v[0])} spacing={1} className="w-full rounded-2xl bg-secondary p-1">
        {options.map(([v, text]) => (
          <ToggleGroupItem key={v} value={v}
            className="h-11 flex-1 rounded-xl text-[15px] font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:font-semibold aria-pressed:text-foreground aria-pressed:shadow-sm">
            {text}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </section>
  );
}

function RouteSummary({ route, favorite, onFavorite }: { route: Route; favorite: boolean; onFavorite: () => void }) {
  const trains = useLiveTrains(route.legs.map((l) => l.line));
  const now = useNow();
  const plan = trains && planTimes(route.legs, trains, now);
  const first = plan?.legs[0];
  return (
    <section aria-label="추천 경로" className="mt-3 rounded-2xl border border-border p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          {plan ? (
            <>
              <p className="text-xl font-bold tabular-nums">{clock(plan.arrive)} 도착{!plan.live && <span className="text-base font-semibold text-muted-foreground"> 예상</span>}</p>
              <p className="text-[15px] text-muted-foreground">
                {minutes((plan.arrive - now) / 1000)}분 · {route.transfers ? `환승 ${route.transfers}번` : '갈아타지 않아요'}
              </p>
            </>
          ) : (
            <p className="text-[15px]">
              <b className="text-xl font-bold">약 {minutes(route.seconds)}분</b>
              <span className="ml-2 text-muted-foreground">{route.transfers ? `환승 ${route.transfers}번` : '갈아타지 않아요'}</span>
            </p>
          )}
        </div>
        <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-pressed={favorite} aria-label={favorite ? '즐겨찾기에서 빼기' : '즐겨찾기에 넣기'} onClick={onFavorite}>
          <Star className={favorite ? 'fill-alarm text-alarm' : 'text-muted-foreground'} />
        </Button>
      </div>
      {first && (
        <p role="status" className="mt-2 rounded-xl bg-secondary px-3 py-2 text-[15px]">
          {first.live
            ? <><b className="font-semibold">{route.legs[0].names[0]}역 다음 열차 {waitText(first.board - now)}</b> <span className="text-muted-foreground">({clock(first.board)})</span></>
            : <span className="text-muted-foreground">{route.legs[0].names[0]}역으로 오는 열차가 아직 안 보여요.</span>}
        </p>
      )}
      <div className="mt-4">
        <Journey legs={route.legs} current={0} progress={null} times={plan?.legs ?? route.legs.map(() => null)} showNow={false} />
      </div>
    </section>
  );
}

type Picking = { kind: 'from' | 'to' } | { kind: 'via'; index: number } | null;

export function Setup({ onStart }: { onStart: (trip: Trip, push: boolean) => void }) {
  const { network, simulated, error } = useNetwork();
  const stations = useStationNames(network);
  const lineStations = useLineStations(network);
  const saved = useSavedRoutes();
  const [spec, setSpec] = useState<Partial<RouteSpec> & { via: string[]; mode: RouteSpec['mode'] }>({ via: [], mode: 'fast' });
  const route = useRoute(network, spec);
  const [mode, setMode] = useState<Trip['mode']>('waiting');
  const [lead, setLead] = useState('1');
  const [picking, setPicking] = useState<Picking>(null);

  const [canPush, setCanPush] = useState(false);
  const [push, setPush] = useState(true);
  useEffect(() => { fetchPushConfig().then((c) => setCanPush(c.mode !== 'off'), () => {}); }, []);

  const full = spec.from && spec.to ? (spec as RouteSpec) : null;
  const learned = network ? Object.keys(network.seconds).length + Object.keys(network.predicted ?? {}).length : 0;

  const pick = (name: string) => {
    if (!picking) return;
    if (picking.kind === 'via') {
      const via = [...spec.via];
      via[picking.index] = name;
      setSpec({ ...spec, via });
      setPicking(null);
    } else {
      setSpec({ ...spec, [picking.kind]: name });
      setPicking(picking.kind === 'from' && !spec.to ? { kind: 'to' } : null);
    }
  };
  const begin = () => {
    if (!full || !route) return;
    saved.used(full);
    onStart({ legs: route.legs, mode, lead: Number(lead), startedAt: Date.now() }, canPush && push);
  };
  const preview = () => { alarm.ring('strong'); setTimeout(alarm.stop, 2500); };

  const row = (label: string, value: string | undefined, onClick: () => void, onRemove?: () => void) => (
    <div className="relative flex items-center">
      <button type="button" onClick={onClick}
        className="relative flex min-h-16 w-full flex-col justify-center rounded-xl pr-16 pl-12 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        <span aria-hidden className={`absolute top-1/2 left-4 z-10 -translate-y-1/2 rounded-full border-primary bg-card ${onRemove ? 'ml-0.5 size-3 border-3' : 'size-4 border-4'}`} />
        <span className="text-[13px] text-muted-foreground">{label}</span>
        <span className={value ? 'text-lg font-bold' : 'text-lg font-semibold text-muted-foreground/70'}>{value ?? '역을 골라 주세요'}</span>
      </button>
      {onRemove && (
        <Button variant="ghost" size="icon" aria-label={`${label} ${value ?? ''} 빼기`} onClick={onRemove} className="absolute right-4 size-11 rounded-full"><X /></Button>
      )}
    </div>
  );
  const exclude = (keep?: string) => [spec.from, spec.to, ...spec.via].filter((n): n is string => !!n && n !== keep);

  return (
    <div className="mx-auto flex min-h-dvh max-w-md flex-col px-5 pt-8">
      <h1 className="text-[26px] leading-snug font-bold tracking-tight">푹 자요.<br />내릴 때 깨워 드릴게요.</h1>

      {saved.favorites.length > 0 && (
        <section aria-label="즐겨찾기" className="mt-5 -mx-5 flex gap-2 overflow-x-auto px-5 pb-1">
          {saved.favorites.map((f) => (
            <Button key={specLabel(f) + f.mode} variant="secondary" className="h-10 shrink-0 rounded-full px-4 font-medium" onClick={() => setSpec(f)}>
              <Star aria-hidden className="fill-alarm text-alarm" />{specLabel(f)}
            </Button>
          ))}
        </section>
      )}

      <div className="relative mt-6 rounded-2xl border border-border p-1 [&>div+div]:before:absolute [&>div+div]:before:top-0 [&>div+div]:before:right-16 [&>div+div]:before:left-12 [&>div+div]:before:h-px [&>div+div]:before:bg-border">
        <span aria-hidden className="absolute top-[2.65rem] bottom-[2.65rem] left-[27px] w-1 bg-primary/30" />
        {row('타는 역', spec.from, () => setPicking({ kind: 'from' }))}
        {spec.via.map((v, i) => row(`경유 ${i + 1}`, v || undefined, () => setPicking({ kind: 'via', index: i }),
          () => setSpec({ ...spec, via: spec.via.filter((_, j) => j !== i) })))}
        {row('내리는 역', spec.to, () => setPicking({ kind: 'to' }))}
        {spec.via.length === 0 && (
          <Button variant="ghost" size="icon" aria-label="타는 역과 내리는 역 바꾸기" onClick={() => setSpec({ ...spec, from: spec.to, to: spec.from })}
            className="absolute top-1/2 right-3 size-11 -translate-y-1/2 rounded-full border border-border bg-card"><ArrowUpDown /></Button>
        )}
      </div>
      {spec.via.length < MAX_VIA && (
        <Button variant="ghost" className="mt-1 h-11 self-start px-2 text-[15px] text-primary"
          onClick={() => { setSpec({ ...spec, via: [...spec.via, ''] }); setPicking({ kind: 'via', index: spec.via.length }); }}>
          <Plus />경유역 추가<span className="font-normal text-muted-foreground">· 갈아탈 역을 직접 정해요</span>
        </Button>
      )}

      {error && !network && <p role="alert" className="mt-3 rounded-2xl bg-secondary p-4 text-[15px]">{error}</p>}

      {full && (
        <>
          <div className="mt-4">
            <Choice label="어떤 길로 갈까요?" value={spec.mode} onChange={(v) => setSpec({ ...spec, mode: v as RouteSpec['mode'] })}
              options={[['fast', '가장 빠른 길'], ['few', '덜 갈아타는 길']]} />
          </div>
          {route
            ? <RouteSummary route={route} favorite={saved.isFavorite(full)} onFavorite={() => saved.toggleFavorite(full)} />
            : route === null && <p role="alert" className="mt-3 rounded-2xl bg-secondary p-4 text-[15px]">이 역들을 잇는 길을 찾지 못했어요. 경유역을 바꿔 보세요.</p>}
          {route && (
            <p className="mt-2 pl-1 text-sm text-muted-foreground">
              {simulated ? '모의 데이터로 계산했어요.' : learned ? '지금 달리는 열차로 잰 역간 시간과 실시간 위치로 계산했어요.' : '역간 시간을 재는 중이라 평균 시간으로 계산했어요.'}
            </p>
          )}
        </>
      )}
      {!full && saved.recent.length > 0 && (
        <section aria-label="최근 경로" className="mt-4">
          <h2 className="mb-2 text-sm font-semibold text-muted-foreground">최근 경로</h2>
          <div className="flex flex-wrap gap-2">
            {saved.recent.map((r) => (
              <Button key={specLabel(r) + r.mode} variant="secondary" className="h-10 rounded-full px-4 font-medium" onClick={() => setSpec(r)}>{specLabel(r)}</Button>
            ))}
          </div>
        </section>
      )}

      <div className="mt-6 flex flex-col gap-5">
        <Choice label="지금 어디에 있나요?" value={mode} onChange={(v) => setMode(v as Trip['mode'])} options={[['waiting', '타기 전이에요'], ['onboard', '이미 탔어요']]} />
        <Choice label="언제 깨울까요?" value={lead} onChange={setLead} options={[['1', '1역 전'], ['2', '2역 전'], ['3', '3역 전']]} />
        {canPush && (
          <label className="flex min-h-15 items-center justify-between gap-4 rounded-2xl border border-border px-4 py-3">
            <span>
              <span className="block text-base font-semibold">화면 꺼도 깨우기</span>
              <span className="block text-sm text-muted-foreground">토스 푸시로 내릴 때를 알려 드려요</span>
            </span>
            <Switch checked={push} onCheckedChange={setPush} className="scale-125" />
          </label>
        )}
        <Button variant="ghost" className="h-11 self-start px-2 text-[15px] text-muted-foreground" onClick={preview}><Volume2 />알람 소리 미리 듣기</Button>
      </div>

      <div className="sticky bottom-0 mt-auto bg-linear-to-t from-background from-70% pt-6 pb-[calc(1.25rem+env(safe-area-inset-bottom))]">
        <Button size="xl" className="w-full" disabled={!route || spec.via.some((v) => !v)} onClick={begin}>알람 시작하기</Button>
      </div>

      <StationPicker open={picking !== null} stations={stations} lines={lineStations}
        title={picking?.kind === 'from' ? '어디서 타세요?' : picking?.kind === 'to' ? '어디서 내리세요?' : '어디를 거쳐 갈까요?'}
        exclude={exclude(picking?.kind === 'via' ? spec.via[picking.index] : picking ? spec[picking.kind] : undefined)}
        onClose={() => { setPicking(null); setSpec((s) => ({ ...s, via: s.via.filter(Boolean) })); }} onPick={pick} />
    </div>
  );
}
