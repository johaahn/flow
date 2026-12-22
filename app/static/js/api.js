// Wrapper fetch global : ajoute automatiquement l'en-tête X-CSRF-Token
// (récupéré via GET /api/csrf-token au chargement) sur toute requête mutante.
// Charge en premier dans index.html pour couvrir tous les modules.
(function () {
  let tokenReady = null;
  let csrfToken = null;

  function loadToken() {
    if (tokenReady) return tokenReady;
    tokenReady = fetch('/api/csrf-token')
      .then((r) => (r.ok ? r.json() : {}))
      .then((body) => { csrfToken = body.token || null; })
      .catch(() => {});
    return tokenReady;
  }

  const originalFetch = window.fetch.bind(window);
  window.fetch = function (url, options) {
    const opts = options || {};
    const method = (opts.method || 'GET').toUpperCase();
    if (!['POST', 'PUT', 'DELETE', 'PATCH'].includes(method)) {
      return originalFetch(url, opts);
    }
    return loadToken().then(() => {
      if (csrfToken) {
        const headers = new Headers(opts.headers || {});
        headers.set('X-CSRF-Token', csrfToken);
        opts.headers = headers;
      }
      return originalFetch(url, opts);
    });
  };

  loadToken();
})();
