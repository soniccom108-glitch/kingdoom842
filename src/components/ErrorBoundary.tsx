import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'حدث خطأ غير متوقع',
    };
  }

  componentDidCatch(error: Error): void {
    console.error('App ErrorBoundary caught error:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          dir="rtl"
          className="min-h-screen flex items-center justify-center p-6"
          style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
        >
          <div className="pos-surface max-w-md w-full rounded-2xl p-6 text-center space-y-4">
            <h1 className="text-lg font-extrabold">حدث خطأ مؤقت في التطبيق</h1>
            <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
              تم إيقاف العملية لحماية بياناتك. بياناتك المحلية محفوظة بأمان، ويمكنك إعادة تحميل الصفحة للمتابعة.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-accent rounded-xl px-5 py-2.5 text-sm font-extrabold cursor-pointer"
            >
              إعادة تحميل التطبيق
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
