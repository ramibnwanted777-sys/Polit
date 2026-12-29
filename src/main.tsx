import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import {localizeApiError} from './shared/errors';
import type {Language} from './shared/types';

// Translate raw English / JSON API errors into the merchant's UI language before
// any component displays them. Original server messages stay untouched in logs.
(function installFriendlyApiErrors() {
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return;
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const response = await originalFetch(input, init);
    try {
      const url =
        typeof input === 'string'
          ? input
          : input instanceof URL
          ? input.toString()
          : input instanceof Request
          ? input.url
          : '';
      if (!url.includes('/api/') || response.ok) return response;
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) return response;
      const raw = await response.clone().text();
      const data = JSON.parse(raw) as Record<string, unknown>;
      if (!data || typeof data !== 'object' || typeof data.error !== 'string') return response;
      const saved = (() => {
        try {
          return window.localStorage.getItem('orderpilot_lang') || 'ar';
        } catch {
          return 'ar';
        }
      })();
      const language: Language = saved === 'fr' || saved === 'en' ? saved : 'ar';
      const friendly = localizeApiError(data.error, language);
      if (friendly === data.error) return response;
      const headers = new Headers(response.headers);
      headers.delete('content-length');
      headers.delete('content-encoding');
      return new Response(JSON.stringify({ ...data, error: friendly }), {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } catch {
      return response;
    }
  };
})();

createRoot(document.getElementById('root')!).render(<App />);
