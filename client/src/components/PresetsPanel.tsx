import { BookmarkPlus, Sparkles } from 'lucide-react';
import type { PresetItem } from '@shared/settings';

interface PresetsPanelProps {
  presets: PresetItem[];
  activePreset: string;
  customPreset: PresetItem | null;
  onSelectPreset: (preset: PresetItem) => void;
  onSaveCustomPreset: () => void;
}

export function PresetsPanel({
  presets,
  activePreset,
  customPreset,
  onSelectPreset,
  onSaveCustomPreset,
}: PresetsPanelProps) {
  return (
    <section
      role="tabpanel"
      aria-label="تأثيرات جاهزة"
      className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-[var(--ink)]">تأثيرات جاهزة</h2>
          <p className="mt-0.5 text-sm text-[var(--mut)]">
            اختر تأثيراً وسيُطبَّق فوراً أثناء التشغيل
          </p>
        </div>

        <button
          type="button"
          onClick={onSaveCustomPreset}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--acc)] bg-[var(--acc-soft)] px-3.5 text-xs font-bold text-[var(--acc)] transition-opacity hover:opacity-90 focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 whitespace-nowrap"
        >
          <BookmarkPlus className="h-4 w-4" aria-hidden="true" />
          <span>حفظ كتأثير خاص بي</span>
        </button>
      </div>

      {customPreset && (
        <div className="mb-3">
          <button
            type="button"
            aria-pressed={activePreset === customPreset.name}
            onClick={() => onSelectPreset(customPreset)}
            className={`flex min-h-[54px] w-full items-center justify-between gap-3 rounded-xl border-2 px-4 py-2.5 text-right transition-colors focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 ${
              activePreset === customPreset.name
                ? 'border-[var(--acc)] bg-[var(--acc-soft)]'
                : 'border-dashed border-[var(--acc)]/50 bg-[var(--pan2)] hover:opacity-95'
            }`}
          >
            <div>
              <div className="flex items-center gap-1.5 text-sm font-extrabold text-[var(--ink)]">
                <Sparkles className="h-4 w-4 text-[var(--acc)]" aria-hidden="true" />
                <span>{customPreset.name}</span>
              </div>
              <div className="text-xs text-[var(--mut)]">{customPreset.description}</div>
            </div>
            <span className="rounded-lg bg-[var(--acc)] px-2.5 py-1 text-[11px] font-bold text-[var(--on)]">
              تطبيق
            </span>
          </button>
        </div>
      )}

      <div className="grid grid-cols-2 gap-2">
        {presets.map((preset) => {
          const isActive = activePreset === preset.name;
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => onSelectPreset(preset)}
              className={`min-h-[60px] rounded-xl border-2 p-3 text-right transition-colors focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 ${
                isActive
                  ? 'border-[var(--acc)] bg-[var(--acc-soft)]'
                  : 'border-transparent bg-[var(--pan2)] hover:opacity-90'
              }`}
            >
              <span className="block text-sm font-bold text-[var(--ink)]">{preset.name}</span>
              <span className="mt-0.5 block text-xs text-[var(--mut)] leading-snug">
                {preset.description}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
