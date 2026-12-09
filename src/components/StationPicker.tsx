import { useState } from 'react';
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { Input } from '@/components/ui/input';
import type { StationName } from '@/lib/network';
import { LineBadge } from './LineBadge';

interface Props { open: boolean; title: string; stations: StationName[]; exclude: string[]; onClose: () => void; onPick: (name: string) => void }

export function StationPicker({ open, title, stations, exclude, onClose, onPick }: Props) {
  const [query, setQuery] = useState('');
  const q = query.trim().replace(/역$/, '');
  const found = stations.filter((s) => !exclude.includes(s.name) && s.name.includes(q)).slice(0, 100);
  const pick = (name: string) => { setQuery(''); onPick(name); };

  return (
    <Drawer open={open} onOpenChange={(o) => { if (!o) { setQuery(''); onClose(); } }} showSwipeHandle>
      <DrawerContent className="h-[80dvh]">
        <DrawerHeader className="gap-3 px-5 pt-4 text-left!">
          <DrawerTitle className="text-left text-xl font-bold">{title}</DrawerTitle>
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="역 이름 검색" aria-label="역 이름 검색"
            className="h-12 rounded-xl border-0 bg-muted px-4 text-base md:text-base" />
        </DrawerHeader>
        <ul className="mt-2 flex-1 overflow-y-auto px-2 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          {found.map((s) => (
            <li key={s.name}>
              <button type="button" onClick={() => pick(s.name)}
                className="flex min-h-13 w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-base font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 active:bg-muted">
                {s.name}
                <span className="flex gap-1">{s.lines.map((l) => <LineBadge key={l} line={l} />)}</span>
              </button>
            </li>
          ))}
          {found.length === 0 && <li className="px-3 py-8 text-center text-base text-muted-foreground">{stations.length ? '찾는 역이 없어요.' : '노선 정보를 불러오는 중이에요.'}</li>}
        </ul>
      </DrawerContent>
    </Drawer>
  );
}
