// Wrapper fetch global : ajoute automatiquement l'en-tête X-CSRF-Token
// (lu depuis la balise meta injectée par le serveur) sur toute requête mutante.
// Charge en premier dans index.html pour couvrir tous les modules.
(function () {
  const originalFetch = window.fetch.bind(window);
  window.fetch = function (url, options) {
    const opts = options || {};
    const method = (opts.method || 'GET').toUpperCase();
    if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
      const meta = document.querySelector('meta[name="csrf-token"]');
      if (meta && meta.content) {
        const headers = new Headers(opts.headers || {});
        headers.set('X-CSRF-Token', meta.content);
        opts.headers = headers;
      }
    }
    return originalFetch(url, opts);
  };
})();
