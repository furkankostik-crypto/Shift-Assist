import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import './index.css';
import './i18n'; // Initialize i18n
import { initPreventPullToRefresh } from './utils/preventPullToRefresh';
import { isNativeAndroid } from './utils/platform';

// Mark native Android WebView root for CSS backdrop-filter guard
if (isNativeAndroid()) {
  document.documentElement.classList.add('native-android');
}

// Block mobile browser pull-to-refresh gesture
initPreventPullToRefresh();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
