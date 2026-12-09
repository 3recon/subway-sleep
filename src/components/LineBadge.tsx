import { cn } from '@/lib/utils';
import { LINES } from '../../shared/lines.ts';

/** 노선 색 원. 숫자 노선은 숫자만, 나머지는 짧은 이름을 쓴다. */
export function LineBadge({ line, className }: { line: string; className?: string }) {
  const info = LINES[line];
  if (!info) return null;
  const wide = info.short.length > 1;
  return (
    <span
      title={info.name}
      aria-label={info.name}
      className={cn('inline-flex h-6 shrink-0 items-center justify-center rounded-full text-xs font-bold', wide ? 'px-2' : 'w-6', className)}
      style={{ backgroundColor: info.color, color: info.dark ? '#1a1a1a' : '#fff' }}
    >
      {info.short}
    </span>
  );
}
