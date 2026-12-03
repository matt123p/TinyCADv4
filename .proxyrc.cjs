// Serve generated engine assets unchanged during Parcel development. Production
// builds copy this same directory after verifying its manifest.
// Parcel loads this file instead of .proxyrc, so retain its API routes too.
const fs = require('node:fs');
const path = require('node:path');
const { createProxyMiddleware } = require('http-proxy-middleware');
module.exports = (app) => {
  const workspace = process.env.TARGET_SYSTEM === 'workspace';
  if (workspace) {
    const port = Number(process.env.TINYCAD_WORKSPACE_PORT ?? 8080);
    app.use(createProxyMiddleware('/workspace-api', {
      target: `http://127.0.0.1:${port}`,
      onError(_error, _request, response) {
        response.writeHead(503, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({
          message: 'Start the workspace development server with npm run workspace.',
        }));
      },
    }));
  }

  if (process.env.TARGET_SYSTEM === 'web') {
    app.use(createProxyMiddleware('/api/cloud-storage/', {
      target: 'https://localhost:5001',
      changeOrigin: true,
      // The loopback service uses an ASP.NET development certificate.
      secure: false,
      onProxyReq(proxyRequest, request) {
        // Browsers omit Origin on same-origin GET requests.
        if (request.method === 'GET' &&
            !request.headers.origin &&
            request.headers.host === 'localhost:1234' &&
            request.socket.encrypted &&
            request.headers['sec-fetch-site'] === 'same-origin' &&
            request.headers['x-tinycad-cloud'] === '1') {
          proxyRequest.setHeader('Origin', 'https://localhost:1234');
        }
      },
    }));
  }

  const routes = JSON.parse(
    fs.readFileSync(path.join(__dirname, '.proxyrc'), 'utf8'),
  );
  for (const [route, options] of Object.entries(routes)) {
    const context = workspace && route === '/api'
      ? (pathname) => pathname.startsWith(route) && !/^\/api\/cloud-storage(?:\/|$)/.test(pathname)
      : route;
    app.use(createProxyMiddleware(context, {
      ...options,
      onProxyReq(proxyRequest, request) {
        // Local cloud cookies are shared across localhost ports and use Path=/.
        const cookies = request.headers.cookie;
        if (!cookies) return;
        const forwardedCookies = cookies.split(';')
          .filter((cookie) => !cookie.trimStart().startsWith('__Host-TinyCAD.Cloud.'));
        if (forwardedCookies.length) proxyRequest.setHeader('Cookie', forwardedCookies.join(';'));
        else proxyRequest.removeHeader('Cookie');
      },
    }));
  }
  app.use('/engines/ngspice', (request, response) => {
    const name = (request.url || '').split('?')[0].replace(/^\//, '');
    if (!['ngspice.js', 'ngspice.wasm', 'manifest.json'].includes(name)) {
      response.statusCode = 404;
      response.end();
      return;
    }
    const target = path.join(__dirname, 'public/engines/ngspice', name);
    if (!fs.existsSync(target)) {
      response.statusCode = 503;
      response.end('Build the pinned WASM engine with npm run engine:wasm.');
      return;
    }
    response.setHeader(
      'Content-Type',
      name.endsWith('.wasm')
        ? 'application/wasm'
        : name.endsWith('.js')
        ? 'text/javascript'
        : 'application/json',
    );
    fs.createReadStream(target).pipe(response);
  });
};
