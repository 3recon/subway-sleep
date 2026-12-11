import { BellRing } from 'lucide-react';
import { Fragment } from 'react';
import { lenOf } from '../../shared/engine.ts';
import { clock, WALK_SEC } from '../../shared/eta.ts';
import { LINES } from '../../shared/lines.ts';
import type { Leg } from '../../shared/route.ts';
import { LineBadge } from './LineBadge';

export interface LegTimes { board: number | null; arrive: number; live: boolean }

interface Props {
  legs: Leg[];
  /** 지금 타고 있거나 기다리는 구간 */
  current: number;
  /** 이번 구간 진행도(역 단위). 모르면 null */
  progress: number | null;
  /** 구간마다 탑승·도착 예정 시각. 지난 구간이나 모르면 null */
  times: (LegTimes | null)[];
  /** 지금 구간에 '타고 있어요/기다리는 중' 표시. 경로 미리 보기에서는 끈다 */
  showNow?: boolean;
}

const PASSED = '#d5dbd8';
const colorOf = (line: string) => LINES[line]?.color ?? '#888';

/** 지도 앱 길찾기처럼 세로 노선 줄에 역을 찍어 보여 준다. 갈아탈 역과 내릴 역에 종 표시를 단다. */
export function Journey({ legs, current, progress, times, showNow = true }: Props) {
  const last = legs.length - 1;
  return (
    <div className="grid grid-cols-[1.75rem_1fr] gap-x-3">
      {legs.map((leg, j) => {
        const past = j < current;
        const color = past ? PASSED : colorOf(leg.line);
        const prev = legs[j - 1];
        const prevColor = prev ? (j - 1 < current ? PASSED : colorOf(prev.line)) : null;
        const t = times[j];
        const before = times[j - 1];
        const isNow = j === current;
        const done = isNow && progress !== null ? Math.max(0, Math.min(1, progress / lenOf(leg))) : null;
        return (
          <Fragment key={j}>
            {/* 타는 역(첫 역 또는 갈아타는 역) */}
            <Rail top={prevColor} bottom={color} dot={color} />
            <Stop
              name={leg.names[0]}
              muted={past}
              tag={j > 0 ? '갈아타기' : null}
              time={j === 0 ? t?.board ?? null : before?.arrive ?? null}
              note={j > 0 && t?.board ? `${clock(t.board)} ${LINES[leg.line]?.name ?? ''} 타기 · 걸어서 약 ${Math.round(WALK_SEC / 60)}분` : null}
            />

            {/* 타고 가는 구간 */}
            <Rail top={color} bottom={color} marker={done !== null && progress! >= 0 ? done : null} markerColor={color} />
            <div className={`flex min-h-16 flex-col justify-center gap-1 py-3 ${past ? 'opacity-50' : ''}`}>
              <p className="flex items-center gap-2 text-[15px] font-medium">
                <LineBadge line={leg.line} />
                <span>{leg.names[1]} 방면</span>
                <span className="text-muted-foreground">{lenOf(leg)}개 역</span>
                {isNow && showNow && <span className="rounded-md bg-primary/10 px-1.5 py-0.5 text-xs font-bold text-primary">{progress !== null && progress >= 0.1 ? '타고 있어요' : '기다리는 중'}</span>}
              </p>
            </div>

            {/* 내리는 역 */}
            {j === last && (
              <>
                <Rail top={color} bottom={null} dot={color} />
                <Stop name={leg.names[leg.names.length - 1]} muted={false} tag="내리기" time={t?.arrive ?? null} note={null} />
              </>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}

/** 왼쪽 노선 줄. top/bottom은 위·아래 반쪽 줄 색(null이면 줄 없음), dot은 역 동그라미 색 */
function Rail({ top, bottom, dot, marker, markerColor }: { top: string | null; bottom: string | null; dot?: string; marker?: number | null; markerColor?: string }) {
  return (
    <div aria-hidden className="relative flex justify-center">
      {top && <span className="absolute top-0 h-1/2 w-1.5" style={{ backgroundColor: top }} />}
      {bottom && <span className="absolute bottom-0 h-1/2 w-1.5" style={{ backgroundColor: bottom }} />}
      {dot && <span className="relative z-10 my-auto size-5 rounded-full border-[5px] bg-white" style={{ borderColor: dot }} />}
      {marker != null && (
        <span className="absolute z-10 size-4 -translate-y-1/2 rounded-full border-[3px] border-white shadow-md transition-[top] duration-1000 ease-linear"
          style={{ top: `${marker * 100}%`, backgroundColor: markerColor }} />
      )}
    </div>
  );
}

function Stop({ name, muted, tag, time, note }: { name: string; muted: boolean; tag: '갈아타기' | '내리기' | null; time: number | null; note: string | null }) {
  return (
    <div className={`flex min-h-12 flex-col justify-center py-1 ${muted ? 'opacity-50' : ''}`}>
      <div className="flex items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-2">
          <span className="truncate text-lg font-bold">{name}</span>
          {tag && (
            <span className="flex shrink-0 items-center gap-1 rounded-full bg-alarm/25 px-2 py-0.5 text-xs font-bold text-[#7a5d00]">
              <BellRing aria-hidden className="size-3" />{tag}
            </span>
          )}
        </p>
        {time !== null && <span className="shrink-0 text-[15px] font-semibold tabular-nums">{clock(time)}</span>}
      </div>
      {note && <p className="text-sm text-muted-foreground tabular-nums">{note}</p>}
    </div>
  );
}
