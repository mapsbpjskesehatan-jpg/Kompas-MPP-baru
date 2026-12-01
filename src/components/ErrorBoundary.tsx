import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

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
      message: error.message || 'Terjadi kesalahan saat memproses data.',
    };
  }

  componentDidCatch(error: Error) {
    console.error('KOMPAS MPP ErrorBoundary caught:', error);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    let displayDetail = this.state.message;
    try {
      const parsed = JSON.parse(this.state.message) as {
        error?: string;
        operationType?: string;
        path?: string;
      };
      if (parsed?.error) {
        displayDetail = `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
      }
    } catch {
      // keep raw message
    }

    return (
      <div className="min-h-screen workspace-3d-canvas flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white rounded-2xl p-6 surface-3d space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Terjadi Gangguan Koneksi Data
              </h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                Sistem mendeteksi kendala saat membaca atau menyimpan data ke Cloud Database.
              </p>
            </div>
          </div>

          <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-xs text-rose-800 break-words">
            {displayDetail}
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                this.setState({ hasError: false, message: '' });
                window.location.reload();
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-gradient-to-r from-teal-700 to-emerald-600 rounded-lg cursor-pointer btn-3d-primary"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Muat Ulang Dashboard
            </button>
          </div>
        </div>
      </div>
    );
  }
}
