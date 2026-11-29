const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const root = path.resolve(__dirname, '../web');
const port = Number(process.env.PORT || 4173);
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml', '.json':'application/json' };
const server = http.createServer(async (req,res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let name = decodeURIComponent(url.pathname);
    if (name.startsWith('/web/')) name = name.slice(4);
    if (name === '/') name = '/reference-preview.html';
    const target = path.resolve(root, '.' + name);
    if (target !== root && !target.startsWith(root + path.sep)) { res.writeHead(403);res.end('Forbidden');return; }
    const data = await fs.readFile(target);
    res.writeHead(200, {'Content-Type':types[path.extname(target)] || 'application/octet-stream', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'});
    res.end(data);
  } catch(error) { res.writeHead(error.code === 'ENOENT' ? 404 : 400);res.end('Unable to load preview asset'); }
});
server.listen(port,'127.0.0.1',()=>process.stdout.write('Phone editor preview: http://127.0.0.1:' + port + '/reference-preview.html\n'));
