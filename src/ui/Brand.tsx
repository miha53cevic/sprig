import { LOGO } from '../shared/logo.ts';
import { cn } from './cn.ts';

interface BrandProps {
  /** A heading where the name is the screen's title (Start), a span in a bar */
  as?: 'span' | 'h1';
  className?: string;
}

/** The name, as every page writes it: sprig with lens's accent dot. */
export function Brand({ as: Tag = 'span', className }: BrandProps) {
  return (
    <Tag
      data-part='brand'
      className={cn('m-0 mr-1 flex-none font-serif text-xl leading-none font-bold tracking-[-0.01em]', className)}
    >
      sprig<em className='text-accent not-italic'>.</em>
    </Tag>
  );
}

/** The bar's wordmark: the leaf drawn in the theme's text and accent, then the name. */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span data-part='wordmark' className={cn('inline-flex flex-none items-center gap-2', className)}>
      <svg
        width={20}
        height={20}
        viewBox='0 0 64 64'
        fill='none'
        strokeWidth={7}
        strokeLinecap='round'
        strokeLinejoin='round'
        aria-hidden
      >
        <path d={LOGO.stem} stroke='var(--text)' />
        <path d={LOGO.leaf} stroke='var(--accent)' />
      </svg>
      <Brand />
    </span>
  );
}

/** The app icon (src/icons/icon.svg), cropped to its square: the file's margin is for macOS's Dock. */
export function AppIcon({ size = 64 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox='98 98 828 828' aria-hidden>
      <rect
        x='100'
        y='100'
        width='824'
        height='824'
        rx='184'
        fill={LOGO.paper}
        stroke='#1d1b18'
        strokeOpacity='.08'
        strokeWidth='4'
      />
      <g transform={LOGO.transform} fill='none' strokeWidth='7' strokeLinecap='round' strokeLinejoin='round'>
        <path d={LOGO.stem} stroke={LOGO.ink} />
        <path d={LOGO.leaf} stroke={LOGO.accent} />
      </g>
    </svg>
  );
}
