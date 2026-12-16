import { cp, lstat, mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readGallery } from './gallery.mjs';

const projectDirectory = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUTPUT_TYPES = new Set(['.html', '.css', '.js', '.json', '.svg', '.ico', '.jpg', '.jpeg', '.png', '.webp', '.avif', '.woff', '.woff2', '.ttf', '.otf', '.xml']);

function safeJSON(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
}

/** Build a portable static version; PHP handlers and documentation stay out. */
export async function buildSite({
  sourceDirectory = path.join(projectDirectory, 'public'),
  outputDirectory = path.join(projectDirectory, 'dist'),
} = {}) {
  const source = path.resolve(sourceDirectory);
  const output = path.resolve(outputDirectory);
  if (source === output || source.startsWith(output + path.sep) || output.startsWith(source + path.sep)) {
    throw new Error('Source and output directories must be separate.');
  }
  const index = await lstat(path.join(source, 'index.html'));
  if (!index.isFile() || index.isSymbolicLink()) throw new Error('public/index.html must be a regular file.');

  const gallery = await readGallery(path.join(source, 'works'));
  const galleryNames = new Set(gallery.images.map(image => image.name));
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  await cp(source, output, {
    recursive: true,
    filter: async entry => {
      const relative = path.relative(source, entry);
      if (!relative) return true;
      const segments = relative.split(path.sep);
      if (segments.some(segment => segment.startsWith('.') || segment === 'node_modules')) return false;
      const stat = await lstat(entry);
      if (stat.isSymbolicLink()) return false;
      if (segments[0] === 'works') {
        return segments.length === 1 ? stat.isDirectory() : segments.length === 2 && stat.isFile() && galleryNames.has(segments[1]);
      }
      if (stat.isDirectory()) return true;
      return relative === 'robots.txt' || OUTPUT_TYPES.has(path.extname(entry).toLowerCase());
    },
  });
  await mkdir(path.join(output, 'works'), { recursive: true });
  await mkdir(path.join(output, 'assets'), { recursive: true });
  await writeFile(path.join(output, 'works-manifest.json'), JSON.stringify(gallery, null, 2) + '\n');
  await writeFile(path.join(output, 'assets', 'works-manifest.js'), `window.__WORKS__ = ${safeJSON(gallery)};\nwindow.__STATIC_GALLERY__ = true;\n`);
  return { outputDirectory: output, count: gallery.count };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const result = await buildSite();
  console.log(`Static site built in dist. Real photographs: ${result.count}.`);
}
