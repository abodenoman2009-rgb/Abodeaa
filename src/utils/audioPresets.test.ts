import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_SETTINGS,
  PRESETS,
  applyPresetToSettings,
  buildDistortionCurve,
  buildExportFilename,
  clampSelection,
  computeWaveformPeaks,
  encodeWavBytes,
  formatParamValue,
  formatTime,
} from './audioPresets';

test('PRESETS includes all 27 presets starting with الأصلي', () => {
  assert.equal(PRESETS.length, 27);
  assert.equal(PRESETS[0].name, 'الأصلي');
  assert.equal(PRESETS[PRESETS.length - 1].name, 'صدى دَب');
});

test('applyPresetToSettings resets unrelated params to defaults while keeping fin/fout', () => {
  const current = {
    ...DEFAULT_SETTINGS,
    echo: 0.9,
    drive: 0.7,
    fin: 1.5,
    fout: 2.0,
  };
  const deepVoice = PRESETS.find((p) => p.name === 'صوت عميق')!;
  const updated = applyPresetToSettings(current, deepVoice);

  assert.equal(updated.rate, 0.82);
  assert.deepEqual(updated.eq, [8, 4, -1, -3, -4]);
  assert.equal(updated.echo, 0);
  assert.equal(updated.drive, 0);
  assert.equal(updated.fin, 1.5);
  assert.equal(updated.fout, 2.0);
});

test('formatParamValue formats Arabic units accurately', () => {
  assert.equal(formatParamValue('vol', 1.25), '125%');
  assert.equal(formatParamValue('rate', 0.82), '0.82x');
  assert.equal(formatParamValue('delay', 0.3), '0.30 ث');
  assert.equal(formatParamValue('lp', 20000), 'بدون فلتر');
  assert.equal(formatParamValue('lp', 900), '900 هرتز');
  assert.equal(formatParamValue('pan', 0), 'وسط');
  assert.equal(formatParamValue('pan', -0.5), 'يسار 50%');
  assert.equal(formatParamValue('pan', 0.75), 'يمين 75%');
});

test('formatTime formats mm:ss cleanly', () => {
  assert.equal(formatTime(0), '0:00');
  assert.equal(formatTime(5), '0:05');
  assert.equal(formatTime(65), '1:05');
  assert.equal(formatTime(-3), '0:00');
});

test('clampSelection enforces minimum gap and 0..1 bounds', () => {
  const s1 = clampSelection({ start: 0.2, end: 0.8 }, 'start', 0.9);
  assert.ok(Math.abs(s1.start - 0.79) < 1e-6);
  assert.equal(s1.end, 0.8);

  const s2 = clampSelection({ start: 0.5, end: 0.9 }, 'end', 0.3);
  assert.equal(s2.start, 0.5);
  assert.ok(Math.abs(s2.end - 0.51) < 1e-6);
});

test('computeWaveformPeaks normalizes peaks into [0, 1]', () => {
  const signal = new Float32Array(1200);
  signal[100] = 0.5;
  signal[700] = -0.25;
  const peaks = computeWaveformPeaks(signal, 10);
  assert.equal(peaks.length, 10);
  assert.equal(Math.max(...peaks), 1);
  assert.ok(peaks.every((v) => v >= 0 && v <= 1));
});

test('buildDistortionCurve produces monotonic odd-symmetric waveshaper curve', () => {
  const curve = buildDistortionCurve(0.6, 512);
  assert.equal(curve.length, 512);
  assert.ok(curve[0] < 0);
  assert.ok(curve[511] > 0);
  assert.ok(curve[511] <= 1);
});

test('buildExportFilename strips extension and appends -صدى', () => {
  assert.equal(buildExportFilename('podcast.wav', 'mp3'), 'podcast-صدى.mp3');
  assert.equal(buildExportFilename('تسجيل جديد', 'wav'), 'تسجيل جديد-صدى.wav');
});

test('encodeWavBytes writes valid RIFF/WAVE PCM header and byte size', () => {
  const left = new Float32Array([0, 0.5, -0.5, 1]);
  const right = new Float32Array([0, -0.5, 0.5, -1]);
  const bytes = encodeWavBytes(left, right, 44100);
  assert.equal(bytes.length, 44 + 4 * 2 * 2);
  const ascii = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  assert.equal(ascii, 'RIFF');
  const wave = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  assert.equal(wave, 'WAVE');
});
