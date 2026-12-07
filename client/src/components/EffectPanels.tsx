import type { EffectSettings } from '@shared/settings';
import { EQ_BANDS } from '../utils/clientUtils';

interface SliderRowProps {
  id: string;
  label: string;
  valueLabel: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  onCommit: () => void;
}

function SliderRow({
  id,
  label,
  valueLabel,
  value,
  min,
  max,
  step,
  onChange,
  onCommit,
}: SliderRowProps) {
  return (
    <div className="mb-4 last:mb-0">
      <div className="mb-1 flex items-center justify-between gap-2 text-sm">
        <label htmlFor={id} className="font-semibold text-[var(--ink)]">
          {label}
        </label>
        <output htmlFor={id} className="font-mono-num text-xs font-bold text-[var(--acc)]">
          {valueLabel}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onPointerUp={onCommit}
        onKeyUp={onCommit}
        onBlur={onCommit}
        className="sada-range focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
      />
    </div>
  );
}

interface ToggleRowProps {
  label: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}

function ToggleRow({ label, description, checked, onChange }: ToggleRowProps) {
  return (
    <label className="mt-3 flex min-h-[48px] cursor-pointer items-center justify-between gap-3 rounded-xl bg-[var(--pan2)] px-3.5 py-2.5">
      <div>
        <span className="block text-sm font-bold text-[var(--ink)]">{label}</span>
        <span className="block text-xs text-[var(--mut)]">{description}</span>
      </div>
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="h-5 w-5 shrink-0 accent-[var(--acc)]"
      />
    </label>
  );
}

interface PanelBaseProps {
  settings: EffectSettings;
  onUpdate: (updater: (prev: EffectSettings) => EffectSettings, commit?: boolean) => void;
  onCommit: () => void;
}

export function TonePanel({ settings, onUpdate, onCommit }: PanelBaseProps) {
  return (
    <section
      role="tabpanel"
      aria-label="الصوت والوضوح"
      className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4"
    >
      <h2 className="text-base font-bold text-[var(--ink)]">الصوت والوضوح</h2>
      <p className="mt-0.5 mb-4 text-sm text-[var(--mut)]">
        مستوى الصوت، السرعة، النغمة المستقلة، إزالة الضوضاء والتلاشي
      </p>

      <SliderRow
        id="rng-vol"
        label="مستوى الصوت"
        valueLabel={`${Math.round(settings.volume * 100)}%`}
        value={settings.volume}
        min={0}
        max={2}
        step={0.01}
        onChange={(v) => onUpdate((p) => ({ ...p, volume: v }), false)}
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-speed"
        label="السرعة والنغمة معاً"
        valueLabel={`${settings.speed.toFixed(2)}x`}
        value={settings.speed}
        min={0.5}
        max={2}
        step={0.01}
        onChange={(v) => onUpdate((p) => ({ ...p, speed: v }), false)}
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-pitch"
        label="النغمة المستقلة عن السرعة"
        valueLabel={`${settings.pitchSemitones > 0 ? '+' : ''}${settings.pitchSemitones} نصف درجة`}
        value={settings.pitchSemitones}
        min={-12}
        max={12}
        step={1}
        onChange={(v) => onUpdate((p) => ({ ...p, pitchSemitones: Math.round(v) }), false)}
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-denoise"
        label="إزالة الضوضاء"
        valueLabel={settings.denoise === 0 ? 'إيقاف' : `${Math.round(settings.denoise * 100)}%`}
        value={settings.denoise}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => onUpdate((p) => ({ ...p, denoise: v }), false)}
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-fadein"
        label="تلاشي البداية"
        valueLabel={`${settings.fadeIn.toFixed(1)} ث`}
        value={settings.fadeIn}
        min={0}
        max={10}
        step={0.1}
        onChange={(v) => onUpdate((p) => ({ ...p, fadeIn: v }), false)}
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-fadeout"
        label="تلاشي النهاية"
        valueLabel={`${settings.fadeOut.toFixed(1)} ث`}
        value={settings.fadeOut}
        min={0}
        max={10}
        step={0.1}
        onChange={(v) => onUpdate((p) => ({ ...p, fadeOut: v }), false)}
        onCommit={onCommit}
      />

      <ToggleRow
        label="تحسين الصوت (Clean)"
        description="إزالة الترددات المنخفضة الزائدة مع ضغط متوازن للكلام"
        checked={settings.clean}
        onChange={(checked) => onUpdate((p) => ({ ...p, clean: checked }), true)}
      />

      <ToggleRow
        label="موازنة شدة الصوت (Normalize)"
        description="توحيد مستوى الصوت وفق معيار البث (loudnorm) عند التصدير"
        checked={settings.normalize}
        onChange={(checked) => onUpdate((p) => ({ ...p, normalize: checked }), true)}
      />
    </section>
  );
}

export function EqPanel({ settings, onUpdate, onCommit }: PanelBaseProps) {
  return (
    <section
      role="tabpanel"
      aria-label="الموازن"
      className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4"
    >
      <div className="mb-4 flex items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-[var(--ink)]">الموازن (5 نطاقات)</h2>
          <p className="mt-0.5 text-sm text-[var(--mut)]">
            ارفع أو اخفض كل نطاق ترددي بمدى ±12 dB
          </p>
        </div>
        <button
          type="button"
          onClick={() => onUpdate((p) => ({ ...p, eq: [0, 0, 0, 0, 0] }), true)}
          className="min-h-[40px] rounded-lg bg-[var(--pan2)] px-3 text-xs font-bold text-[var(--ink)] hover:opacity-90 whitespace-nowrap"
        >
          تصفير الموازن
        </button>
      </div>

      <div className="grid grid-cols-5 gap-2 text-center" dir="ltr">
        {EQ_BANDS.map((band, index) => {
          const val = settings.eq[index] ?? 0;
          const formatted = `${val > 0 ? '+' : ''}${Math.round(val)}`;
          return (
            <div key={band.freqLabel} className="flex flex-col items-center">
              <div className="eq-vertical-wrap">
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={val}
                  aria-label={`${band.name} ${band.freqLabel} هرتز`}
                  onChange={(e) => {
                    const nextVal = parseFloat(e.target.value);
                    onUpdate((p) => {
                      const nextEq = [...p.eq] as [number, number, number, number, number];
                      nextEq[index] = nextVal;
                      return { ...p, eq: nextEq };
                    }, false);
                  }}
                  onPointerUp={onCommit}
                  onKeyUp={onCommit}
                  onBlur={onCommit}
                  className="sada-range-vert focus-visible:outline-3 focus-visible:outline-[var(--acc2)] focus-visible:outline-offset-2"
                />
              </div>
              <b className="font-mono-num mt-1 text-xs font-bold text-[var(--acc)]">{formatted}</b>
              <span className="font-mono-num mt-0.5 text-[11px] text-[var(--mut)]">
                {band.freqLabel}
              </span>
              <span className="text-[11px] font-medium text-[var(--mut)]">{band.name}</span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function EchoPanel({ settings, onUpdate, onCommit }: PanelBaseProps) {
  return (
    <section
      role="tabpanel"
      aria-label="الصدى والقاعة"
      className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4"
    >
      <h2 className="text-base font-bold text-[var(--ink)]">الصدى والقاعة</h2>
      <p className="mt-0.5 mb-4 text-sm text-[var(--mut)]">أضف عمقاً ومساحة لصوتك</p>

      <SliderRow
        id="rng-echo-mix"
        label="قوة الصدى"
        valueLabel={`${Math.round(settings.echo.mix * 100)}%`}
        value={settings.echo.mix}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) =>
          onUpdate((p) => ({ ...p, echo: { ...p.echo, mix: v } }), false)
        }
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-echo-delay"
        label="مدة التأخير"
        valueLabel={`${settings.echo.delay.toFixed(2)} ث`}
        value={settings.echo.delay}
        min={0.05}
        max={1}
        step={0.01}
        onChange={(v) =>
          onUpdate((p) => ({ ...p, echo: { ...p.echo, delay: v } }), false)
        }
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-echo-fb"
        label="تكرار الصدى"
        valueLabel={`${Math.round(settings.echo.feedback * 100)}%`}
        value={settings.echo.feedback}
        min={0}
        max={0.85}
        step={0.01}
        onChange={(v) =>
          onUpdate((p) => ({ ...p, echo: { ...p.echo, feedback: v } }), false)
        }
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-reverb"
        label="صدى القاعة (Reverb)"
        valueLabel={`${Math.round(settings.reverb * 100)}%`}
        value={settings.reverb}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => onUpdate((p) => ({ ...p, reverb: v }), false)}
        onCommit={onCommit}
      />
    </section>
  );
}

export function CreativePanel({ settings, onUpdate, onCommit }: PanelBaseProps) {
  const panLabel =
    Math.abs(settings.pan) < 0.01
      ? 'وسط'
      : `${settings.pan < 0 ? 'يسار ' : 'يمين '}${Math.round(Math.abs(settings.pan) * 100)}%`;

  return (
    <section
      role="tabpanel"
      aria-label="مؤثرات إبداعية"
      className="rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-4"
    >
      <h2 className="text-base font-bold text-[var(--ink)]">مؤثرات إبداعية</h2>
      <p className="mt-0.5 mb-4 text-sm text-[var(--mut)]">
        تشويه، فلتر الترددات، كورس، فلانجر، ترمولو، روبوت وتوازن الستيريو
      </p>

      <SliderRow
        id="rng-drive"
        label="تشويه (Drive)"
        valueLabel={`${Math.round(settings.drive * 100)}%`}
        value={settings.drive}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => onUpdate((p) => ({ ...p, drive: v }), false)}
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-lp"
        label="فلتر الترددات العالية (Lowpass)"
        valueLabel={settings.lowpass >= 19950 ? 'بدون فلتر' : `${Math.round(settings.lowpass)} هرتز`}
        value={settings.lowpass}
        min={300}
        max={20000}
        step={50}
        onChange={(v) => onUpdate((p) => ({ ...p, lowpass: v }), false)}
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-chorus"
        label="كورس (تعدد الأصوات)"
        valueLabel={`${Math.round(settings.chorus * 100)}%`}
        value={settings.chorus}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => onUpdate((p) => ({ ...p, chorus: v }), false)}
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-flanger"
        label="فلانجر (نفّاث)"
        valueLabel={`${Math.round(settings.flanger * 100)}%`}
        value={settings.flanger}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) => onUpdate((p) => ({ ...p, flanger: v }), false)}
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-trem-depth"
        label="ترمولو (اهتزاز)"
        valueLabel={`${Math.round(settings.tremolo.depth * 100)}%`}
        value={settings.tremolo.depth}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) =>
          onUpdate((p) => ({ ...p, tremolo: { ...p.tremolo, depth: v } }), false)
        }
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-trem-rate"
        label="سرعة الترمولو"
        valueLabel={`${settings.tremolo.rate.toFixed(1)} هرتز`}
        value={settings.tremolo.rate}
        min={0.5}
        max={15}
        step={0.1}
        onChange={(v) =>
          onUpdate((p) => ({ ...p, tremolo: { ...p.tremolo, rate: v } }), false)
        }
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-robot-mix"
        label="تأثير الروبوت"
        valueLabel={`${Math.round(settings.robot.mix * 100)}%`}
        value={settings.robot.mix}
        min={0}
        max={1}
        step={0.01}
        onChange={(v) =>
          onUpdate((p) => ({ ...p, robot: { ...p.robot, mix: v } }), false)
        }
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-robot-freq"
        label="تردد الروبوت"
        valueLabel={`${Math.round(settings.robot.freq)} هرتز`}
        value={settings.robot.freq}
        min={20}
        max={400}
        step={1}
        onChange={(v) =>
          onUpdate((p) => ({ ...p, robot: { ...p.robot, freq: Math.round(v) } }), false)
        }
        onCommit={onCommit}
      />

      <SliderRow
        id="rng-pan"
        label="التوازن يمين / يسار"
        valueLabel={panLabel}
        value={settings.pan}
        min={-1}
        max={1}
        step={0.01}
        onChange={(v) => onUpdate((p) => ({ ...p, pan: v }), false)}
        onCommit={onCommit}
      />
    </section>
  );
}
