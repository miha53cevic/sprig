import { cn } from './cn.ts';

interface BrandProps {
  /** A heading where the name is the screen's title (Start), a span in a bar */
  as?: 'span' | 'h1';
  className?: string;
}

/** The name, as every page writes it: sprig with lens's accent dot. The mark is the favicon and the README's. */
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
        <path d='M22 58V6' stroke='var(--text)' />
        <path d='M22 38C22 24 32 16 48 16C48 30 38 38 22 38Z' stroke='var(--accent)' />
      </svg>
      <Brand />
    </span>
  );
}
