import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Ein unerwarteter Fehler ist aufgetreten.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI ErrorBoundary:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleResetAndReload = () => {
    try {
      window.localStorage.removeItem('viraldossier_plan_v1');
      window.localStorage.removeItem('viraldossier_packs_v1');
      window.localStorage.removeItem('viraldossier_compliance_v1');
    } catch {
      // Ignore storage errors
    }
    window.location.reload();
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F6F6F4] text-[#111110] px-6 py-12">
        <div className="max-w-lg w-full bg-white border border-[#E2E2DE] p-8">
          <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#1B3F8B] mb-3">
            Anzeige-Wiederherstellung
          </p>
          <h1 className="font-serif text-[28px] leading-tight font-medium mb-3">
            Die Ansicht konnte nicht geladen werden.
          </h1>
          <p className="text-[14px] text-[#5F5F5B] leading-relaxed mb-5">
            {this.state.message}
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={this.handleReload}
              className="px-4 py-2.5 bg-[#1B3F8B] text-white text-[13px] font-medium hover:bg-[#153270] cursor-pointer"
            >
              Neu laden
            </button>
            <button
              type="button"
              onClick={this.handleResetAndReload}
              className="px-4 py-2.5 border border-[#D4D4CE] bg-white text-[#111110] text-[13px] font-medium hover:bg-[#F6F6F4] cursor-pointer"
            >
              Speicher zurücksetzen &amp; neu laden
            </button>
          </div>
        </div>
      </div>
    );
  }
}
