import { createServer, get } from 'node:http';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { extname, resolve, sep } from 'node:path';

const port = Number(process.env.PORT || 4173);
const root = resolve(fileURLToPath(new URL(process.argv.includes('--dist') ? './dist/' : './', import.meta.url)));
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png'
};
const launch = process.argv.includes('--open') && process.platform === 'win32';
const address = 'http://127.0.0.1:' + port;
const marker = 'Gunu-Gelince';

function openBrowser() {
  execFile('cmd.exe', ['/d', '/c', 'start', '', address + '/#abonelik-takibi'], { windowsHide: true }, error => {
    if (error) console.error('Tarayıcı açılamadı. Adres: ' + address);
  });
}

const server = createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    const target = resolve(root, '.' + (path === '/' ? '/index.html' : path));
    const type = types[extname(target)];
    if (!target.startsWith(root + sep) || !type) throw new Error('Dosya bulunamadı.');
    const content = await readFile(target);
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Local-App': marker });
    res.end(content);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Dosya bulunamadı.');
  }
});

server.on('error', error => {
  const fail = () => {
    console.error('Yerel sunucu başlatılamadı: ' + error.message);
    process.exitCode = 1;
  };
  if (!launch || error.code !== 'EADDRINUSE') {
    fail();
    return;
  }
  const request = get(address, response => {
    response.resume();
    if (response.headers['x-local-app'] === marker) openBrowser();
    else fail();
  });
  request.setTimeout(2000, () => request.destroy());
  request.on('error', fail);
});

server.listen(port, '127.0.0.1', () => {
  console.log(address);
  if (launch) openBrowser();
});
