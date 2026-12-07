import { Component, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
}

class ErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Handled by fallback UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="flex min-h-dvh items-center justify-center bg-[var(--bg)] p-6 text-center text-[var(--ink)]"
        >
          <div className="max-w-md rounded-2xl border border-[var(--line)] bg-[var(--pan)] p-8">
            <h1 className="text-xl font-extrabold">حدث خطأ غير متوقع</h1>
            <p className="mt-2 text-sm text-[var(--mut)]">
              تعذر عرض المحرر في هذه الجلسة. أعد تحميل الصفحة للمحاولة من جديد.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--acc)] px-6 text-sm font-bold text-[var(--on)]"
            >
              إعادة تحميل الصفحة
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
