import { useRef, type ComponentProps, type ReactNode } from 'react';
import { cn } from './cn.ts';

interface TextFieldProps extends Omit<ComponentProps<'input'>, 'size'> {
  /** Before the text: an icon */
  start?: ReactNode;
  /** After it, inside the box: a key, an option that goes with the text ("switch to it") */
  end?: ReactNode;
  /** What's typed won't do: the box takes the error color */
  invalid?: boolean;
  /** The box's classes (its width); the input's own go in `className` */
  boxClassName?: string;
}

/**
 * A one-line field: a box the height of a small control, holding the input and what goes before and
 * after it. A click anywhere on the box types in it. The chips' field (ChipSelect) has the same box.
 */
export function TextField({ start, end, invalid, boxClassName, className, ...props }: TextFieldProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    // a div, not a label: `end` may be a Checkbox, a label of its own
    <div
      data-part='text-field'
      onPointerDown={(event) => {
        if (event.target !== input.current && !(event.target as Element).closest('label, button')) {
          event.preventDefault();
          input.current?.focus();
        }
      }}
      data-invalid={invalid || undefined}
      className={cn(
        'flex h-control-sm min-w-0 cursor-text items-center gap-2 rounded-sm border border-line-strong bg-bg px-2 text-sm motion-colors focus-within:border-field-focus data-invalid:border-del data-invalid:focus-within:border-del [&>svg]:text-muted',
        boxClassName,
      )}
    >
      {start}
      <input
        ref={input}
        spellCheck={false}
        {...props}
        className={cn(
          'h-full min-w-0 flex-1 border-0 bg-transparent p-0 outline-none placeholder:text-faint',
          className,
        )}
      />
      {end}
    </div>
  );
}
