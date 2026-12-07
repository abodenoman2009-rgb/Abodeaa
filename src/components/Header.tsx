import { Moon, Sun, Plus } from 'lucide-react';

interface HeaderProps {
  hasAudio: boolean;
  isDark: boolean;
  onToggleTheme: () => void;
  onNewFile: () => void;
}

export function Header({ hasAudio, isDark, onToggleTheme, onNewFile }: HeaderProps) {
  return (
    <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-[var(--bg)]/95 backdrop-blur-md">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-4">
        <div className="flex items-center gap-2.5 shrink-0">
          <svg
            viewBox="0 0 32 32"
            className="h-8 w-8 shrink-0"
            aria-hidden="true"
          >
            <rect width="32" height="32" rx="9" fill="var(--acc)" />
            <g fill="var(--on)">
              <rect x="6" y="13" width="3" height="6" rx="1.5" />
              <rect x="11" y="8" width="3" height="16" rx="1.5" />
              <rect x="16" y="11" width="3" height="10" rx="1.5" />
              <rect x="21" y="6" width="3" height="20" rx="1.5" />
            </g>
          </svg>
          <span className="text-xl font-extrabold tracking-tight text-[var(--ink)] whitespace-nowrap">
            ستوديو صدى
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'التبديل إلى الوضع النهاري' : 'التبديل إلى الوضع الليلي'}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[var(--pan2)] px-3 text-sm font-bold text-[var(--ink)] transition-colors hover:opacity-90 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap"
          >
            {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
          </button>

          {hasAudio && (
            <button
              type="button"
              onClick={onNewFile}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--pan2)] px-4 text-sm font-bold text-[var(--ink)] transition-colors hover:opacity-90 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>ملف جديد</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
