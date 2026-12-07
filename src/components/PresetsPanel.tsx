import type { PresetDefinition } from '../types/audio';
import { PRESETS } from '../utils/audioPresets';

interface PresetsPanelProps {
  activePreset: string;
  onSelectPreset: (preset: PresetDefinition) => void;
}

export function PresetsPanel({ activePreset, onSelectPreset }: PresetsPanelProps) {
  return (
    <section
      role="tabpanel"
      aria-label="تأثيرات جاهزة"
      className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4"
    >
      <h2 className="text-base font-bold text-[var(--ink)]">تأثيرات جاهزة</h2>
      <p className="mt-0.5 mb-3 text-sm text-[var(--mut)]">
        اختر تأثيراً وسيُطبَّق فوراً أثناء التشغيل
      </p>

      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        {PRESETS.map((preset) => {
          const isSelected = activePreset === preset.name;
          return (
            <button
              key={preset.name}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelectPreset(preset)}
              className={`min-h-[64px] rounded-xl border-2 p-3 text-start transition-colors focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2 ${
                isSelected
                  ? 'border-[var(--acc)] bg-[var(--acc-soft)]'
                  : 'border-transparent bg-[var(--pan2)] hover:border-[var(--line)]'
              }`}
            >
              <span className="block text-sm font-bold text-[var(--ink)]">
                {preset.name}
              </span>
              <small className="mt-0.5 block text-xs font-normal text-[var(--mut)]">
                {preset.description}
              </small>
            </button>
          );
        })}
      </div>
    </section>
  );
}
