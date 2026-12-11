import { LocateFixed } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Drawer, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { getFix, loadCoords } from '@/lib/location';
import { nearestStop, stopsFrom, type Spot } from '../../shared/locate.ts';
import type { Leg } from '../../shared/route.ts';
import { LineBadge } from './LineBadge';

type State =
  | { kind: 'locating' }
  | { kind: 'found'; spot: Spot }
  | { kind: 'pick'; why: 'underground' | 'denied' | 'far' | 'manual' };

const WHY: Record<Extract<State, { kind: 'pick' }>['why'], string> = {
  underground: '지하라서 위치를 잡지 못했어요. 지금 있는 역이나 방금 지난 역을 골라 주세요.',
  denied: '위치 권한이 없어서 위치를 확인할 수 없어요. 지금 있는 역이나 방금 지난 역을 골라 주세요.',
  far: '경로에 있는 역 근처가 아니에요. 지금 있는 역이나 방금 지난 역을 골라 주세요.',
  manual: '지금 있는 역이나 방금 지난 역을 골라 주세요.',
};

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  legs: Leg[];
  /** 지금 타고 있거나 기다리는 구간 */
  fromLeg: number;
  /** 지금 추정한 위치(이번 구간의 역 번호). 모르면 null */
  current: number | null;
  onPlace: (leg: number, index: number) => void;
}

/** 지금 어느 역인지 확인한다. 지상에서는 GPS로 찾아 되묻고, 못 찾으면 직접 고르게 한다. */
export function WhereAmI({ open, onOpenChange, legs, fromLeg, current, onPlace }: Props) {
  const [state, setState] = useState<State>({ kind: 'locating' });
  const run = useRef(0);

  const locate = async () => {
    const id = ++run.current;
    setState({ kind: 'locating' });
    const [fix, coords] = await Promise.all([getFix(), loadCoords().catch(() => ({}))]);
    if (id !== run.current) return;
    if (fix === 'denied') return setState({ kind: 'pick', why: 'denied' });
    if (!fix || fix.accuracy > 200) return setState({ kind: 'pick', why: 'underground' });
    const spot = nearestStop(legs, fromLeg, coords, fix);
    setState(spot ? { kind: 'found', spot } : { kind: 'pick', why: 'far' });
  };

  useEffect(() => {
    if (open) locate();
    else run.current++;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const choose = (leg: number, index: number) => {
    onPlace(leg, index);
    onOpenChange(false);
  };

  return (
    <Drawer open={open} onOpenChange={onOpenChange} showSwipeHandle>
      <DrawerContent className="dark">
        {state.kind === 'locating' && (
          <DrawerHeader className="px-5 pt-4 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
            <DrawerTitle className="text-left text-xl font-bold">위치를 확인하고 있어요</DrawerTitle>
            <DrawerDescription className="text-left text-base">지상 구간이면 지금 역을 바로 찾아요.</DrawerDescription>
            <Button variant="ghost" className="mt-3 h-11 self-start rounded-xl px-3 text-base" onClick={() => { run.current++; setState({ kind: 'pick', why: 'manual' }); }}>
              기다리지 않고 직접 고르기
            </Button>
          </DrawerHeader>
        )}

        {state.kind === 'found' && (
          <div className="px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <DrawerHeader className="p-0">
              <DrawerTitle className="text-left text-2xl font-bold">{state.spot.name}역이 맞나요?</DrawerTitle>
              <DrawerDescription className="text-left text-base">위치로 찾았어요 · 역에서 약 {Math.max(10, Math.round(state.spot.meters / 10) * 10)}m</DrawerDescription>
            </DrawerHeader>
            <div className="mt-5 flex flex-col gap-2">
              <Button size="xl" className="w-full" onClick={() => choose(state.spot.leg, state.spot.index)}>네, 맞아요</Button>
              <Button size="xl" variant="secondary" className="w-full" onClick={() => setState({ kind: 'pick', why: 'manual' })}>아니요, 직접 고를게요</Button>
            </div>
          </div>
        )}

        {state.kind === 'pick' && (
          <>
            <DrawerHeader className="px-5 pt-4">
              <DrawerTitle className="text-left text-xl font-bold">지금 어느 역이에요?</DrawerTitle>
              <DrawerDescription className="text-left text-base">{WHY[state.why]}</DrawerDescription>
              {state.why !== 'manual' && state.why !== 'denied' && (
                <Button variant="ghost" className="mt-1 h-10 self-start rounded-xl px-2 text-base" onClick={locate}>
                  <LocateFixed aria-hidden />위치 다시 찾기
                </Button>
              )}
            </DrawerHeader>
            <StopList legs={legs} fromLeg={fromLeg} current={current} onChoose={choose} />
          </>
        )}
      </DrawerContent>
    </Drawer>
  );
}

function StopList({ legs, fromLeg, current, onChoose }: { legs: Leg[]; fromLeg: number; current: number | null; onChoose: (leg: number, index: number) => void }) {
  const here = useRef<HTMLLIElement>(null);
  useEffect(() => { here.current?.scrollIntoView({ block: 'center' }); }, []);
  const stops = stopsFrom(legs, fromLeg);
  return (
    <ul className="max-h-[55dvh] overflow-y-auto px-2 pt-1 pb-[calc(1rem+env(safe-area-inset-bottom))]">
      {stops.map((s, i) => {
        const isCurrent = s.leg === fromLeg && current !== null && s.index === Math.max(0, Math.round(current));
        const newLeg = i === 0 || stops[i - 1].leg !== s.leg;
        return (
          <li key={`${s.leg}:${s.index}`} ref={isCurrent ? here : undefined}>
            {newLeg && (
              <p className="flex items-center gap-2 px-3 pt-3 pb-1 text-sm text-muted-foreground">
                <LineBadge line={legs[s.leg].line} />{legs[s.leg].names[1] ?? legs[s.leg].names[0]} 방면
              </p>
            )}
            <button type="button" onClick={() => onChoose(s.leg, s.index)}
              className="flex min-h-14 w-full items-center justify-between rounded-xl px-3 text-left text-lg outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50">
              <span className="font-semibold">{s.name}</span>
              {isCurrent && <span className="text-sm text-muted-foreground">지금 여기로 계산 중</span>}
            </button>
          </li>
        );
      })}
    </ul>
  );
}
