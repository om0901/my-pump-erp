// PERMANENT LIGHT MODE ENFORCEMENT
document.documentElement.classList.remove('dark');
document.documentElement.setAttribute('data-theme', 'light');

// Block unexpected reload executions
if (typeof window !== 'undefined') {
  try {
    window.location.reload = () => console.warn('Blocked window.location.reload() execution');
  } catch (e) {
    // window.location.reload is read-only in strict mode ES modules
  }

  // Intercept any uncaught exceptions or unhandled promise rejections globally
  window.addEventListener('error', (e) => {
    console.error('Handled unhandled error at window level without reload:', e.error || e.message);
    if (e && e.preventDefault) e.preventDefault();
  });
  window.addEventListener('unhandledrejection', (e) => {
    console.error('Handled unhandled promise rejection at window level without reload:', e.reason);
    if (e && e.preventDefault) e.preventDefault();
  });
}

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.jsx';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
