import clsx from 'clsx';
import { LoaderCircle } from 'lucide-react';

interface SpinnerProps {
  size?: number;
  className?: string;
}

/** Work on its way (a button's pull, a fetch): it turns, even with less motion asked for. */
export function Spinner({ size = 14, className }: SpinnerProps) {
  return <LoaderCircle size={size} className={clsx('spin', className)} aria-hidden='true' />;
}
