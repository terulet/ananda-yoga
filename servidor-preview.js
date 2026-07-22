// Servidor estático mínimo para previsualizar el sitio y el panel en local.
//   node servidor-preview.js   →   http://localhost:4173  (panel en /admin/)
// Módulo ES: el package.json del proyecto declara "type": "module".
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RAIZ = path.dirname(fileURLToPath(import.meta.url));
const PUERTO = Number(process.env.PORT) || 4173;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.mp4': 'video/mp4', '.webm': 'video/webm',
};

http.createServer((req, res) => {
  const url = decodeURIComponent((req.url || '/').split('?')[0]);
  // Las carpetas sirven su index.html: '/' y '/admin/' funcionan igual que en producción.
  const relativo = url.endsWith('/') ? path.join(url, 'index.html') : url;
  const fichero = path.join(RAIZ, relativo);

  // No salir nunca de la raíz del proyecto.
  if (!fichero.startsWith(RAIZ)) {
    res.writeHead(403);
    return res.end('Prohibido');
  }

  fs.readFile(fichero, (err, datos) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('No encontrado: ' + url);
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(fichero).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(datos);
  });
}).listen(PUERTO, () => {
  console.log(`Sitio  → http://localhost:${PUERTO}`);
  console.log(`Panel  → http://localhost:${PUERTO}/admin/`);
});
