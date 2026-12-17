// The page's entry, bundled by forge.config.ts into dist/app.js.
import { preloadHighlighter } from '@pierre/diffs';
import { createRoot } from 'react-dom/client';
// Tailwind's entry names the layers, so it comes first; then lens's tokens and base styles, then sprig's
import '../ui/styles/tailwind.css';
import '../ui/styles/tokens.css';
import '../ui/styles/base.css';
import './app.css';
import { ErrorBoundary } from '../ui/ErrorBoundary.tsx';
import { motionReady } from '../ui/motion.ts';
import { installTooltips } from '../ui/tooltip.tsx';
import { init } from './actions.ts';
import { App } from './components/App.tsx';

init();
installTooltips();
createRoot(document.getElementById('root')!).render(
  <ErrorBoundary what='this window'>
    <App />
  </ErrorBoundary>,
);
requestAnimationFrame(() => requestAnimationFrame(motionReady));
// the first diff opened needn't wait for the highlighter and its themes: they load once the window is idle
requestIdleCallback(() => void preloadHighlighter({ themes: ['github-light', 'github-dark'], langs: ['text'] }));
