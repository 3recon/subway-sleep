import { cn } from '@/lib/utils';
import { LINES } from '../../shared/lines.ts';

/**
 * 노선 표시. 모든 노선이 같은 크기의 원이라 어디서나 줄이 맞는다.
 * 숫자 노선은 숫자, 나머지는 원 안에 두 글자씩(수인/분당, 경의/중앙) 넣는다.
 */
export function LineBadge({ line, className }: { line: string; className?: string }) {
  const info = LINES[line];
  if (!info) return null;
  const rows = info.mark ?? [info.short];
  const number = /^\d$/.test(info.short);
  return (
    <span
      title={info.name}
      aria-label={info.name}
      className={cn('inline-flex size-7 shrink-0 flex-col items-center justify-center rounded-full font-bold leading-none tracking-tighter',
        number ? 'text-[15px]' : rows.length > 1 ? 'text-[9px] leading-[1.02]' : 'text-[10.5px]', className)}
      style={{ backgroundColor: info.color, color: info.dark ? '#1a1a1a' : '#fff' }}
    >
      {rows.map((r) => <span key={r}>{r}</span>)}
    </span>
  );
}
