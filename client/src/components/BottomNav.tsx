import { Download, Sliders, Sparkles, Volume2, Waves, Wand2 } from 'lucide-react';
import { TABS, type TabId } from '../utils/clientUtils';

interface NavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
}

const TAB_ICONS: Record<TabId, typeof Sparkles> = {
  fx: Sparkles,
  tone: Volume2,
  eq: Sliders,
  echo: Waves,
  mod: Wand2,
  out: Download,
};

export function DesktopTabRail({ activeTab, onSelectTab }: NavProps) {
  return (
    <div
      role="tablist"
      aria-label="أقسام التحرير"
      className="hidden sm:grid grid-cols-6 gap-1 rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-1.5"
    >
      {TABS.map((tab) => {
        const Icon = TAB_ICONS[tab.id];
        const isActive = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={isActive}
            onClick={() => onSelectTab(tab.id)}
            className={`flex min-h-[44px] items-center justify-center gap-1 rounded-xl px-1.5 text-xs font-bold transition-colors focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap ${
              isActive
                ? 'bg-[var(--acc)] text-[var(--on)]'
                : 'text-[var(--mut)] hover:bg-[var(--pan2)] hover:text-[var(--ink)]'
            }`}
          >
            <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function MobileBottomNav({ activeTab, onSelectTab }: NavProps) {
  return (
    <nav
      role="tablist"
      aria-label="تنقل المحرر"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-[var(--line)] bg-[var(--pan)]/95 backdrop-blur-md sm:hidden"
    >
      <div className="mx-auto flex max-w-xl items-center justify-around px-1 py-1.5 pb-[max(6px,env(safe-area-inset-bottom))]">
        {TABS.map((tab) => {
          const Icon = TAB_ICONS[tab.id];
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={isActive}
              onClick={() => onSelectTab(tab.id)}
              className={`flex min-h-[48px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] transition-colors focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap ${
                isActive
                  ? 'bg-[var(--acc-soft)] font-extrabold text-[var(--acc)]'
                  : 'font-medium text-[var(--mut)]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
