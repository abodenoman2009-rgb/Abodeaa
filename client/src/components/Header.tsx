import { Moon, Plus, Redo2, RotateCcw, Sun, Undo2 } from 'lucide-react';

interface HeaderProps {
  hasMedia: boolean;
  isDark: boolean;
  canUndo: boolean;
  canRedo: boolean;
  onToggleTheme: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onResetEffects: () => void;
  onNewFile: () => void;
}

export function Header({
  hasMedia,
  isDark,
  canUndo,
  canRedo,
  onToggleTheme,
  onUndo,
  onRedo,
  onResetEffects,
  onNewFile,
}: HeaderProps) {
  return (
    <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-[var(--bg)]/92 backdrop-blur-md">
      <div className="mx-auto flex max-w-xl items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
        <div className="flex items-center gap-2 shrink-0">
          <div
            className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[var(--acc)] text-[var(--on)]"
            aria-hidden="true"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5 fill-current">
              <rect x="3" y="9" width="2.8" height="6" rx="1.4" />
              <rect x="7.8" y="4" width="2.8" height="16" rx="1.4" />
              <rect x="12.6" y="7" width="2.8" height="10" rx="1.4" />
              <rect x="17.4" y="2.5" width="2.8" height="19" rx="1.4" />
            </svg>
          </div>
          <span className="whitespace-nowrap text-base font-extrabold tracking-tight text-[var(--ink)] sm:text-lg">
            ستوديو صدى
          </span>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          {hasMedia && (
            <>
              <button
                type="button"
                onClick={onUndo}
                disabled={!canUndo}
                aria-label="تراجع عن آخر تعديل"
                title="تراجع"
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl bg-[var(--pan)] border border-[var(--line)] text-[var(--ink)] transition-opacity hover:bg-[var(--pan2)] disabled:opacity-40 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
              >
                <Undo2 className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onRedo}
                disabled={!canRedo}
                aria-label="إعادة التعديل"
                title="إعادة"
                className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl bg-[var(--pan)] border border-[var(--line)] text-[var(--ink)] transition-opacity hover:bg-[var(--pan2)] disabled:opacity-40 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
              >
                <Redo2 className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={onResetEffects}
                aria-label="إعادة ضبط كل التأثيرات"
                title="إعادة ضبط"
                className="hidden sm:inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--pan)] border border-[var(--line)] px-3 text-xs font-bold text-[var(--ink)] hover:bg-[var(--pan2)] focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>إعادة ضبط</span>
              </button>

              <button
                type="button"
                onClick={onNewFile}
                aria-label="ملف جديد"
                className="inline-flex min-h-[44px] items-center gap-1 rounded-xl bg-[var(--pan2)] px-2.5 sm:px-3 text-xs font-bold text-[var(--ink)] hover:opacity-90 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden sm:inline">ملف جديد</span>
                <span className="sm:hidden">جديد</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={isDark ? 'التبديل إلى الوضع الفاتح' : 'التبديل إلى الوضع الداكن'}
            className="grid min-h-[44px] min-w-[44px] place-items-center rounded-xl bg-[var(--pan)] border border-[var(--line)] text-[var(--ink)] hover:bg-[var(--pan2)] focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
          >
            {isDark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>
      </div>
    </header>
  );
}
