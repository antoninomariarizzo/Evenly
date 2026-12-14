import { readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
const root = process.argv[2] || "dist";
async function files(dir) {
  return (
    await Promise.all(
      (await readdir(dir, { withFileTypes: true })).map(async (d) =>
        d.isDirectory() ? files(join(dir, d.name)) : [join(dir, d.name)],
      ),
    )
  ).flat();
}
const paths = (await files(root)).filter(
  (p) => /\.(html|js|css|png|json|woff2?|ttf)$/.test(p) && !p.endsWith("sw.js"),
);
const version = createHash("sha256");
for (const p of paths) version.update(await readFile(p));
const cache = "evenly-shell-" + version.digest("hex").slice(0, 16);
const assets = paths.map((p) => "/" + p.slice(root.length + 1));
await writeFile(
  join(root, "sw.js"),
  `const CACHE=${JSON.stringify(cache)},ASSETS=${JSON.stringify(assets)};
self.addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(ASSETS))));
self.addEventListener('activate',e=>e.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('evenly-shell-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',e=>{const u=new URL(e.request.url);if(e.request.method!=='GET'||u.origin!==self.location.origin||u.pathname.startsWith('/api/'))return;
if(e.request.mode==='navigate'){e.respondWith(fetch(e.request).catch(()=>caches.open(CACHE).then(c=>c.match('/index.html'))));return;}
if(ASSETS.includes(u.pathname))e.respondWith(caches.open(CACHE).then(async c=>(await c.match(u.pathname))||fetch(e.request)));
});
self.addEventListener('sync',e=>{if(e.tag==='evenly-outbox')e.waitUntil(self.clients.matchAll({type:'window'}).then(clients=>clients.forEach(c=>c.postMessage({type:'retry-outbox'}))));});
`,
);
