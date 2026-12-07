import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = path.join(root, '.dist');

const pages = [
  'index.html', 'about.html', 'catalog.html', '404.html', 'sw.js',
  'og-image.png', 'manifest.webmanifest', 'robots.txt', 'sitemap.xml',
  'google99a4ad3c2c9ca121.html', 'yandex_69c04838bf94e804.html',
];
const versionedDirs = { src: /\.js$/, styles: /\.css$/, i18n: /\.json$/ };

const catalog = JSON.parse(await readFile(path.join(root, 'data/tracks.json'), 'utf8'));
const mediaHosts = {
  preview: 'audio-ssl.itunes.apple.com', art: 'is1-ssl.mzstatic.com',
  video: 'video-ssl.itunes.apple.com', artistVideo: 'video-ssl.itunes.apple.com',
  appleUrl: 'music.apple.com', videoUrl: 'music.apple.com', artistVideoUrl: 'music.apple.com',
};
const scheduledIds = new Set();
for (const track of catalog.tracks) {
  if (typeof track.id !== 'string' || !/^\d+$/.test(track.id) || scheduledIds.has(track.id)) {
    throw new Error(`Invalid or duplicate track ID: ${track.id}`);
  }
  scheduledIds.add(track.id);
  for (const [field, host] of Object.entries(mediaHosts)) {
    if (!track[field] && !['preview', 'art', 'appleUrl'].includes(field)) continue;
    const url = new URL(track[field]);
    if (url.protocol !== 'https:' || url.host !== host || url.username || url.password) {
      throw new Error(`Unexpected source for track ${track.id}, field ${field}`);
    }
  }
}
const publicCatalog = {
  ...catalog, tracks: catalog.tracks.map(({ note, ...track }) => track),
};
const publicData = JSON.stringify(publicCatalog);
const versioned = new Map([['data/tracks.json', publicData]]);
for (const [dir, extensions] of Object.entries(versionedDirs)) {
  const entries = await readdir(path.join(root, dir), { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isFile() || !extensions.test(entry.name)) continue;
    const name = `${dir}/${entry.name}`;
    versioned.set(name, await readFile(path.join(root, name), 'utf8'));
  }
}
const hash = createHash('sha256').update(JSON.stringify([...versioned])).digest('hex').slice(0, 16);
const prefix = `/r/${hash}`;

await rm(out, { force: true, recursive: true });
await mkdir(out, { recursive: true });
const linkToVersion = (html) => html.replace(/(href|src)="(styles\/[^"]+|src\/main\.js|data\/tracks\.json)"/g,
  (_, attr, file) => `${attr}="${prefix}/${file}"`);
for (const file of pages) {
  const source = path.join(root, file);
  const target = path.join(out, file);
  if (file.endsWith('.html')) {
    await writeFile(target, linkToVersion(await readFile(source, 'utf8')));
  } else if (file === 'sw.js') {
    const sw = await readFile(source, 'utf8');
    await writeFile(target, sw.replace("const VERSION = 'olensiz-v4'", `const VERSION = 'olensiz-${hash}'`)
      .replace(/'\/(src|styles|i18n|data)\//g, `'${prefix}/$1/`));
  } else {
    await cp(source, target);
  }
}
const icons = await readdir(path.join(root, 'icons'), { withFileTypes: true });
await mkdir(path.join(out, 'icons'));
for (const icon of icons.filter((entry) => entry.isFile() && /\.(?:png|svg|ico)$/.test(entry.name))) {
  await cp(path.join(root, 'icons', icon.name), path.join(out, 'icons', icon.name));
}
for (const [file, contents] of versioned) {
  const target = path.join(out, prefix.slice(1), file);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, contents);
}
await mkdir(path.join(out, 'data'));
await writeFile(path.join(out, 'data', 'tracks.json'), publicData);

const { genres, levelTiers, levelTiersExpert, tracks } = publicCatalog;
await mkdir(path.join(root, '.build'), { recursive: true });
await writeFile(path.join(root, '.build', 'ranked-catalog.json'), JSON.stringify({
  genres, levelTiers, levelTiersExpert,
  tracks: tracks.map(({ id, tier, age, genres }) => ({ id, tier, age, genres })),
}));

const csp = [
  "default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://is1-ssl.mzstatic.com",
  "media-src https://video-ssl.itunes.apple.com https://audio-ssl.itunes.apple.com",
  "connect-src 'self' https://audio-ssl.itunes.apple.com",
  "worker-src 'self'", "manifest-src 'self'", "base-uri 'none'", "object-src 'none'",
  "frame-ancestors 'none'", "form-action 'self'",
].join('; ');
await writeFile(path.join(out, '_headers'), `
/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Strict-Transport-Security: max-age=31536000
/r/*
  Cache-Control: public, max-age=31536000, immutable
/sw.js
  Cache-Control: no-cache
`.trimStart());
await writeFile(path.join(out, '_redirects'), '/ /index.html 200\n');
console.log(`Cloudflare: versioned assets at ${prefix}`);
