import type { AudioEffectSettings, NumericEffectKey, SliderGroupId } from '../types/audio';
import { EQ_BANDS, SLIDER_CONFIGS, formatParamValue } from '../utils/audioPresets';

interface SliderGroupPanelProps {
  title: string;
  subtitle: string;
  group: SliderGroupId;
  settings: AudioEffectSettings;
  showCleanToggle?: boolean;
  onChangeParam: (key: NumericEffectKey, value: number) => void;
  onToggleClean?: (checked: boolean) => void;
}

export function SliderGroupPanel({
  title,
  subtitle,
  group,
  settings,
  showCleanToggle = false,
  onChangeParam,
  onToggleClean,
}: SliderGroupPanelProps) {
  const sliders = SLIDER_CONFIGS.filter((item) => item.group === group);

  return (
    <section
      role="tabpanel"
      aria-label={title}
      className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4"
    >
      <h2 className="text-base font-bold text-[var(--ink)]">{title}</h2>
      <p className="mt-0.5 mb-3 text-sm text-[var(--mut)]">{subtitle}</p>

      <div className="space-y-4">
        {sliders.map((item) => {
          const inputId = `slider-${item.key}`;
          const value = settings[item.key];
          return (
            <div key={item.key} className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1">
              <label htmlFor={inputId} className="text-sm font-medium text-[var(--ink)]">
                {item.label}
              </label>
              <output
                htmlFor={inputId}
                dir="ltr"
                className="tabular-nums text-sm font-bold text-[var(--acc)]"
              >
                {formatParamValue(item.key, value)}
              </output>
              <input
                id={inputId}
                type="range"
                min={item.min}
                max={item.max}
                step={item.step}
                value={value}
                onChange={(e) => onChangeParam(item.key, Number(e.target.value))}
                className="studio-range col-span-2 h-8 w-full"
              />
            </div>
          );
        })}
      </div>

      {showCleanToggle && onToggleClean && (
        <label className="mt-4 flex min-h-[56px] cursor-pointer items-center gap-3 rounded-xl bg-[var(--pan2)] p-3">
          <input
            type="checkbox"
            checked={settings.clean}
            onChange={(e) => onToggleClean(e.target.checked)}
            className="h-5 w-5 shrink-0 accent-[var(--acc)]"
          />
          <span>
            <span className="block text-sm font-bold text-[var(--ink)]">تحسين الصوت</span>
            <small className="block text-xs text-[var(--mut)]">
              يزيل الدمدمة ويثبّت المستوى
            </small>
          </span>
        </label>
      )}
    </section>
  );
}

interface EqPanelProps {
  eq: [number, number, number, number, number];
  onChangeBand: (index: number, value: number) => void;
}

export function EqPanel({ eq, onChangeBand }: EqPanelProps) {
  return (
    <section
      role="tabpanel"
      aria-label="الموازن"
      className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4"
    >
      <h2 className="text-base font-bold text-[var(--ink)]">الموازن</h2>
      <p className="mt-0.5 mb-4 text-sm text-[var(--mut)]">
        ارفع أو اخفض كل نطاق ترددي
      </p>

      <div dir="ltr" className="flex items-stretch justify-between py-2">
        {EQ_BANDS.map((band, index) => {
          const val = eq[index];
          const inputId = `eq-band-${index}`;
          return (
            <div key={band.freqLabel} className="flex w-1/5 flex-col items-center gap-1.5">
              <output
                htmlFor={inputId}
                className="font-mono-num text-xs font-bold text-[var(--acc)]"
              >
                {val > 0 ? `+${val}` : val} dB
              </output>
              <div className="relative h-[170px] w-10">
                <input
                  id={inputId}
                  type="range"
                  min={-12}
                  max={12}
                  step={1}
                  value={val}
                  aria-label={`${band.name} ${band.freqLabel}`}
                  onChange={(e) => onChangeBand(index, Number(e.target.value))}
                  className="studio-range-vertical"
                />
              </div>
              <span className="text-xs font-medium text-[var(--ink)]">{band.name}</span>
              <span className="font-mono-num text-[11px] text-[var(--mut)]">
                {band.freqLabel}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}
