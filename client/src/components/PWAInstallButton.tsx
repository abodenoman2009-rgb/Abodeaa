import { Download, Share, Smartphone, X } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex h-8 items-center gap-1.5 rounded-full bg-[var(--acc)] px-3 text-xs font-extrabold text-[var(--on)] transition-opacity hover:opacity-95"
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        <span>تثبيت التطبيق</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--pan)] px-3 text-xs font-bold text-[var(--ink)] transition-colors hover:border-[var(--acc)]"
        >
          <Smartphone className="h-3.5 w-3.5 text-[var(--acc)]" aria-hidden="true" />
          <span>تثبيت للآيفون</span>
        </button>

        {showIOSGuide &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
              role="dialog"
              aria-modal="true"
              aria-labelledby="ios-install-title"
              dir="rtl"
              lang="ar"
            >
              <div className="w-full max-w-sm rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-5 text-right shadow-2xl">
                <div className="flex items-center justify-between gap-2">
                  <h3 id="ios-install-title" className="text-base font-extrabold text-[var(--ink)]">
                    تثبيت «ستوديو صدى» كتطبيق مستقل
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowIOSGuide(false)}
                    aria-label="إغلاق نافذة التثبيت"
                    className="grid h-8 w-8 place-items-center rounded-full bg-[var(--pan2)] text-[var(--mut)] hover:text-[var(--ink)]"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <ol className="mt-3 space-y-2.5 text-xs leading-relaxed text-[var(--mut)]">
                  <li className="flex items-start gap-2">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[var(--acc-soft)] font-bold text-[var(--acc)]">
                      1
                    </span>
                    <span>
                      افتح رابط التطبيق المباشر في متصفح <strong className="text-[var(--ink)]">Safari</strong>، ثم اضغط على زر <strong className="inline-flex items-center gap-1 text-[var(--ink)]">المشاركة <Share className="inline h-3.5 w-3.5 text-[var(--acc)]" aria-hidden="true" /></strong> أسفل الشاشة.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[var(--acc-soft)] font-bold text-[var(--acc)]">
                      2
                    </span>
                    <span>
                      مرّر للأسفل واختر <strong className="text-[var(--ink)]">إضافة إلى الصفحة الرئيسية (Add to Home Screen)</strong> ثم اضغط <strong className="text-[var(--ink)]">إضافة</strong>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[var(--acc-soft)] font-bold text-[var(--acc)]">
                      3
                    </span>
                    <span>
                      سيفتح التطبيق من الشاشة الرئيسية بواجهة كاملة دون شريط المتصفح.
                    </span>
                  </li>
                </ol>

                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="mt-4 min-h-[42px] w-full rounded-xl bg-[var(--acc)] px-4 py-2 text-xs font-extrabold text-[var(--on)]"
                >
                  فهمت
                </button>
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }

  return null;
}
