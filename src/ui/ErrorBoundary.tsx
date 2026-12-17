import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Bug, RefreshCw, TriangleAlert } from 'lucide-react';
import { Button } from './Button.tsx';
import { CopyCommand } from './CopyCommand.tsx';

interface CrashPanelProps {
  error: Error;
  /** What the page was drawing: "the review", "this screen" */
  what: string;
  /** Report it: the page's own way to report the error; no button without it */
  onReport?: (error: Error) => void;
}

/** What a page shows instead of itself when it failed to draw: what broke, and the way back. */
function CrashPanel({ error, what, onReport }: CrashPanelProps) {
  return (
    <main
      data-part='crash'
      className='mx-auto flex min-h-full max-w-[60ch] flex-col items-center justify-center gap-3 px-4 py-8 text-center text-text'
      role='alert'
    >
      <TriangleAlert size={20} className='text-danger' />
      <h1 className='m-0 text-lg font-semibold'>sprig couldn't draw {what}</h1>
      <p className='m-0 text-sm text-muted'>
        {onReport
          ? 'Reloading starts the page over. If it happens again, report it.'
          : 'Reloading starts the page over. If it happens again, copy the error into a bug report.'}
      </p>
      <CopyCommand command={error.message || error.name} block />
      <span className='flex gap-2'>
        {onReport && (
          <Button data-part='crash-report' onClick={() => onReport(error)}>
            <Bug size={14} />
            Report it
          </Button>
        )}
        <Button variant='primary' onClick={() => location.reload()}>
          <RefreshCw size={14} />
          Reload
        </Button>
      </span>
    </main>
  );
}

interface ErrorBoundaryProps {
  what: string;
  /** Told of each error it catches, beside the console */
  onError?: (error: Error) => void;
  /** The crash panel's Report it */
  onReport?: (error: Error) => void;
  children: ReactNode;
}

/**
 * Catches an error while the page renders, so it shows CrashPanel instead of a blank page. A class
 * because React has no hook for it. It catches render errors only: an action that fails reports
 * in the page's banner.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: unknown): { error: Error } {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    // the stack, for whoever opens the page's devtools
    console.error(error, info.componentStack);
    this.props.onError?.(error instanceof Error ? error : new Error(String(error)));
  }

  override render(): ReactNode {
    return this.state.error ? (
      <CrashPanel error={this.state.error} what={this.props.what} onReport={this.props.onReport} />
    ) : (
      this.props.children
    );
  }
}
