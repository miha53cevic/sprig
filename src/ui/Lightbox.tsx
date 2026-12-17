// An image on its own, as big as the window allows (fit, never upscaled), over the dimmed page, with × in its corner.
// Esc, ×, or a click on the dim closes it (a press that began on the dim, as in Modal). A modal <dialog> with Modal's scrim and fade, and none of its header, body
// or footer. Without showModal (happy-dom) it falls back to the open attribute. As Modal, the image stays until the fade
// has played.
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const DIALOG =
  'm-auto max-h-none max-w-none border-0 bg-transparent p-0 opacity-0 focus-visible:outline-none [transition:opacity_var(--motion-exit),display_var(--motion-exit)_allow-discrete,overlay_var(--motion-exit)_allow-discrete] [&[open]]:opacity-100 [&[open]]:[transition:opacity_var(--motion-enter),display_var(--motion-enter)_allow-discrete,overlay_var(--motion-enter)_allow-discrete] starting:[&[open]]:opacity-0 backdrop:bg-scrim backdrop:opacity-0 backdrop:[transition:opacity_var(--motion-exit),display_var(--motion-exit)_allow-discrete,overlay_var(--motion-exit)_allow-discrete] [&[open]]:backdrop:opacity-100 [&[open]]:backdrop:[transition:opacity_var(--motion-enter),display_var(--motion-enter)_allow-discrete,overlay_var(--motion-enter)_allow-discrete] starting:[&[open]]:backdrop:opacity-0';

/** `src`: the image shown, null when closed */
export function Lightbox({ src, onClose }: { src: string | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressedDim = useRef(false);
  // the image shown: src while open, the last one through the exit
  const [shown, setShown] = useState(src);
  if (src && src !== shown) setShown(src);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (src && !dialog.open) {
      if (dialog.showModal) dialog.showModal();
      else dialog.setAttribute('open', '');
    }
    if (src) return;
    if (dialog.open) {
      if (dialog.close) dialog.close();
      else dialog.toggleAttribute('open', false);
    }
    const exits = dialog.getAnimations?.() ?? [];
    let cancelled = false;
    Promise.all(exits.map((exit) => exit.finished)).then(
      () => !cancelled && setShown(null),
      () => {}, // reopened mid-exit
    );
    return () => {
      cancelled = true;
    };
  }, [src]);
  return (
    <dialog
      ref={ref}
      data-part='lightbox'
      className={DIALOG}
      onClose={onClose}
      // the dialog itself is only the dim around the image
      onPointerDown={(event) => (pressedDim.current = event.target === event.currentTarget)}
      onClick={(event) => pressedDim.current && event.target === event.currentTarget && onClose()}
    >
      {shown && (
        <div className='relative'>
          <img
            src={shown}
            alt=''
            className='block max-h-[calc(var(--screen-h)*0.85)] max-w-[calc(var(--screen-w)-64px)] rounded-md object-contain shadow-3'
          />
          <button
            type='button'
            data-part='lightbox-close'
            aria-label='Close'
            onClick={onClose}
            className='absolute top-2 right-2 inline-grid size-control-sm place-items-center rounded-full bg-raised text-text shadow-2 motion-colors hover:bg-[color-mix(in_oklab,var(--raised)_88%,var(--text))]'
          >
            <X size={15} />
          </button>
        </div>
      )}
    </dialog>
  );
}
