// dist/ 를 하나의 Cloudflare Worker 스크립트로 묶는다
import { readFileSync, readdirSync, writeFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
const root = new URL('../dist/', import.meta.url).pathname;
const types = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png', svg: 'image/svg+xml' };
const files = {};
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files['/' + relative(root, p)] = p; } };
walk(root);
// 음원은 KV에서 제공 (Worker 스크립트 용량 한도)
for (const k of Object.keys(files)) if (k.startsWith('/sfx/')) delete files[k];
const entries = Object.entries(files).map(([url, p]) => {
  const ext = url.split('.').pop();
  const bin = !/^(html|js|css|svg)$/.test(ext);
  const body = bin ? readFileSync(p).toString('base64') : readFileSync(p, 'utf8');
  return `${JSON.stringify(url)}: { t: ${JSON.stringify(types[ext] || 'application/octet-stream')}, b: ${bin}, d: ${JSON.stringify(body)} }`;
});
const src = `const F = {\n${entries.join(',\n')}\n};
export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.pathname.startsWith('/sfx/')) {
      const key = u.pathname.slice(5);
      const data = env.SFX && await env.SFX.get(key, 'arrayBuffer');
      if (!data) return new Response('not found', { status: 404 });
      const t = key.endsWith('.txt') ? 'text/plain; charset=utf-8' : 'audio/mpeg';
      return new Response(data, { headers: { 'content-type': t, 'cache-control': 'public, max-age=86400', 'access-control-allow-origin': '*' } });
    }
    let path = u.pathname === '/' ? '/index.html' : u.pathname;
    const f = F[path] || F['/index.html'];
    const body = f.b ? Uint8Array.from(atob(f.d), (c) => c.charCodeAt(0)) : f.d;
    const immutable = path.startsWith('/assets/');
    return new Response(body, { headers: { 'content-type': f.t, 'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache', 'x-content-type-options': 'nosniff' } });
  },
};\n`;
writeFileSync(new URL('./worker.js', import.meta.url), src);
console.log('worker.js', (src.length / 1024).toFixed(0) + ' KB', Object.keys(files));
