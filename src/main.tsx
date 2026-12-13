import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import './index.css';

if (typeof document !== 'undefined') {
  const preventGestureZoom = (e: Event) => {
    e.preventDefault();
  };
  document.addEventListener('gesturestart', preventGestureZoom, {passive: false});
  document.addEventListener('gesturechange', preventGestureZoom, {passive: false});
  document.addEventListener('gestureend', preventGestureZoom, {passive: false});

  document.addEventListener(
    'touchmove',
    (e: TouchEvent) => {
      if (e.touches.length > 1) {
        e.preventDefault();
      }
    },
    {passive: false},
  );

  document.addEventListener(
    'dblclick',
    (e: MouseEvent) => {
      e.preventDefault();
    },
    {passive: false},
  );
}

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>,
);
