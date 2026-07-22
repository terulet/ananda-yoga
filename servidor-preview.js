// Servidor estático mínimo para previsualizar los HTML de esta carpeta.
const http = require('http');
const fs = require('fs');
const path = require('path');
const RAIZ = __dirname;
const MIME = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };
http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  let fichero = path.join(RAIZ, url === '/' ? 'index.html' : url);
  if (!fichero.startsWith(RAIZ)) { res.writeHead(403); return res.end(); }
  fs.readFile(fichero, (err, datos) => {
    if (err) { res.writeHead(404); return res.end('No encontrado'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(fichero).toLowerCase()] || 'application/octet-stream' });
    res.end(datos);
  });
}).listen(4173, () => console.log('Preview en http://localhost:4173'));
