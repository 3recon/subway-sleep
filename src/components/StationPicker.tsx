import { useEffect, useRef, useState } from 'react';
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import type { LineStations, StationName } from '@/lib/network';
import { cn } from '@/lib/utils';
import { LINES } from '../../shared/lines.ts';
import { LineBadge } from './LineBadge';

interface Props {
  open: boolean;
  title: string;
  stations: StationName[];
  /** 노선별 역 목록(1~9호선, 그다음 나머지) */
  lines: LineStations[];
  exclude: string[];
  onClose: () => void;
  onPick: (name: string) => void;
}

/** 역 고르기. 노선 칩으로 호선을 고르거나, 이름으로 검색한다. */
export function StationPicker({ open, title, stations, lines, exclude, onClose, onPick }: Props) {
  const [query, setQuery] = useState('');
  const [line, setLine] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const q = query.trim().replace(/역$/, '');
  const linesOf = new Map(stations.map((s) => [s.name, s.lines]));
  const ok = (name: string) => !exclude.includes(name) && name.includes(q);

  // 노선을 바꾸면 목록 맨 위로
  useEffect(() => { list.current?.scrollTo({ top: 0 }); }, [line]);

  const close = () => { setQuery(''); setLine(null); onClose(); };
  const pick = (name: string) => { setQuery(''); setLine(null); onPick(name); };

  // 노선을 고르지 않고 검색하면 한 번만 보여 준다(환승역이 여러 노선에 겹치지 않게).
  const flat = !line && q ? stations.filter((s) => ok(s.name)).slice(0, 100) : null;
  const sections = flat ? [] : lines.filter((l) => !line || l.line === line).map((l) => ({ ...l, names: l.names.filter(ok) })).filter((l) => l.names.length);
  const empty = flat ? flat.length === 0 : sections.length === 0;

  const row = (name: string, key: string, current?: string) => (
    <li key={key}>
      <button type="button" onClick={() => pick(name)}
        className="flex min-h-13 w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-base font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted">
        {name}
        <span className="flex gap-1">
          {(linesOf.get(name) ?? []).filter((l) => l !== current).map((l) => <LineBadge key={l} line={l} />)}
        </span>
      </button>
    </li>
  );

  return (
    <Drawer open={open} onOpenChange={(o) => { if (!o) close(); }} showSwipeHandle>
      <DrawerContent className="h-[85dvh]">
        <DrawerHeader className="gap-3 px-5 pt-4 pb-2 text-left!">
          <DrawerTitle className="text-left text-xl font-bold">{title}</DrawerTitle>
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="역 이름 검색" aria-label="역 이름 검색"
            className="h-12 rounded-xl border-0 bg-muted px-4 text-base md:text-base" />
        </DrawerHeader>

        <div role="radiogroup" aria-label="호선" className="flex shrink-0 gap-2 overflow-x-auto px-5 pt-1 pb-3 [scrollbar-width:none]">
          <Chip active={line === null} onClick={() => setLine(null)}>전체</Chip>
          {lines.map((l) => (
            <Chip key={l.line} active={line === l.line} onClick={() => setLine(line === l.line ? null : l.line)}>
              <LineBadge line={l.line} /><span>{/^\d$/.test(LINES[l.line]?.short ?? '') ? '호선' : LINES[l.line]?.short}</span>
            </Chip>
          ))}
        </div>

        <div ref={list} className="flex-1 overflow-y-auto px-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {flat && <ul>{flat.map((s) => row(s.name, s.name))}</ul>}
          {sections.map((l) => (
            <section key={l.line} aria-label={LINES[l.line]?.name}>
              <h3 className="sticky top-0 z-10 flex items-center gap-2 bg-popover px-3 pt-4 pb-2 text-sm font-semibold text-muted-foreground">
                <LineBadge line={l.line} />{LINES[l.line]?.name}
              </h3>
              <ul>{l.names.map((name) => row(name, `${l.line}:${name}`, l.line))}</ul>
            </section>
          ))}
          {empty && <p className="px-3 py-8 text-center text-base text-muted-foreground">{stations.length ? '찾는 역이 없어요.' : '노선 정보를 불러오는 중이에요.'}</p>}
        </div>
      </DrawerContent>
    </Drawer>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" role="radio" aria-checked={active} onClick={onClick}
      className={cn('flex h-10 shrink-0 items-center gap-1 rounded-full px-3.5 text-[15px] font-semibold outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
        active ? 'bg-foreground text-background' : 'bg-muted text-foreground')}>
      {children}
    </button>
  );
}
