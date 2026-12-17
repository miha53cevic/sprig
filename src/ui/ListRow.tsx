import { cn } from './cn.ts';

// under the pointer, unless it is the selected one: that keeps its own look
const LIST_ROW =
  'rounded-md text-left text-muted motion-bg not-disabled:not-data-disabled:not-data-selected:hover:bg-hover-bg not-disabled:not-data-disabled:not-data-selected:hover:text-text data-selected:bg-selected-bg data-selected:text-text data-selected:shadow-[0_0_0_1px_var(--selected-ring)]';

/**
 * A row's look in a list (a decision's choices, the Clear dialog's kinds): a tint
 * under the pointer, the selected look when it's the one open. Its layout is the list's own.
 */
export function listRow(selected: boolean, className?: string) {
  return { 'data-part': 'list-row', className: cn(LIST_ROW, className), 'data-selected': selected || undefined };
}
