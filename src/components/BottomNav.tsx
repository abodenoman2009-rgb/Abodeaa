import {
  Sparkles,
  SlidersHorizontal,
  BarChart3,
  Radio,
  Waves,
  Download,
} from 'lucide-react';
import type { TabId } from '../types/audio';
import { TABS } from '../utils/audioPresets';

interface TabNavProps {
  activeTab: TabId;
  onSelectTab: (tab: TabId) => void;
}

const TAB_ICONS: Record<TabId, typeof Sparkles> = {
  fx: Sparkles,
  tone: SlidersHorizontal,
  eq: BarChart3,
  echo: Radio,
  mod: Waves,
  out: Download,
};

export function DesktopTabRail({ activeTab, onSelectTab }: TabNavProps) {
  return (
    <div
      role="tablist"
      aria-label="أقسام التحرير"
      className="hidden lg:grid grid-cols-6 gap-1.5 rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-1.5"
    >
      {TABS.map((tab) => {
        const Icon = TAB_ICONS[tab.id];
        const isSelected = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isSelected}
            onClick={() => onSelectTab(tab.id)}
            className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-2 text-xs font-bold transition-colors focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap ${
              isSelected
                ? 'bg-[var(--acc)] text-[var(--on)]'
                : 'text-[var(--mut)] hover:bg-[var(--pan2)] hover:text-[var(--ink)]'
            }`}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{tab.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export function MobileBottomNav({ activeTab, onSelectTab }: TabNavProps) {
  return (
    <nav
      role="tablist"
      aria-label="تنقل المحرر"
      className="fixed inset-x-0 bottom-0 z-20 flex border-t border-[var(--line)] bg-[var(--pan)]/95 px-1.5 pt-1 pb-[calc(6px+env(safe-area-inset-bottom,0px))] backdrop-blur-md lg:hidden"
    >
      {TABS.map((tab) => {
        const Icon = TAB_ICONS[tab.id];
        const isSelected = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={isSelected}
            onClick={() => onSelectTab(tab.id)}
            className={`flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] transition-colors focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap ${
              isSelected ? 'font-extrabold text-[var(--acc)]' : 'font-medium text-[var(--mut)]'
            }`}
          >
            <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{tab.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
