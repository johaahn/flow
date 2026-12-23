// Serveur UI local de l'app Electron : rend les templates existants (index/login)
// en remplaçant les deux variables Jinja utilisées (url_for, user) et sert les
// fichiers statiques de app/static. Aucune dépendance externe.

import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

export function renderTemplate(filePath, vars = {}) {
  let html = readFileSync(filePath, 'utf8');
  html = html.replaceAll(/\{\{ url_for\('static', filename='([^']+)'\) \}\}/g, '/static/$1');
  html = html.replaceAll(/\{\{ 'true' if (\w+) else 'false' \}\}/g, (_, k) => (vars[k] ? 'true' : 'false'));
  for (const [k, v] of Object.entries(vars)) {
    html = html.replaceAll(new RegExp(`\\{\\{ ${k} \\}\\}`, 'g'), String(v ?? ''));
  }
  return html;
}

export function createUiServer({ templatesDir, staticDir, user = '' }) {
  const server = createServer((req, res) => {
    const url = (req.url || '/').split('?')[0];
    if (url === '/' || url === '/index.html') {
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(renderTemplate(join(templatesDir, 'index.html'), { user }));
      return;
    }
    if (url === '/login') {
      res.writeHead(200, { 'Content-Type': MIME['.html'] });
      res.end(renderTemplate(join(templatesDir, 'login.html'), {}));
      return;
    }
    if (url.startsWith('/static/')) {
      const rel = normalize(url.slice('/static/'.length)).replace(/^(\.\.[/\\])+/, '');
      const file = join(staticDir, rel);
      if (!file.startsWith(staticDir) || !existsSync(file)) {
        res.writeHead(404).end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
      res.end(readFileSync(file));
      return;
    }
    res.writeHead(404).end('not found');
  });
  return {
    server,
    listen: (port = 0, host = '127.0.0.1') =>
      new Promise((resolve) => server.listen(port, host, () => resolve(server.address().port))),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
