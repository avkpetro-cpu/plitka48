import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createAppServer } from '../server.mjs';
import { buildSite } from './build.mjs';
import { readGallery } from './gallery.mjs';

// A 1 × 1 PNG used only in an automatically removed temporary directory.
// No example pictures are copied into the real site's gallery.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');

async function fixture(t) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'oleg-gallery-'));
  const publicDirectory = path.join(root, 'public');
  const works = path.join(publicDirectory, 'works');
  await mkdir(works, { recursive: true });
  await mkdir(path.join(publicDirectory, 'assets'));
  await writeFile(path.join(publicDirectory, 'index.html'), '<!doctype html><html lang="ru"><title>Test</title><body>Олег</body></html>');
  await writeFile(path.join(publicDirectory, 'assets', 'site.css'), 'body { color: #111; }');
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, publicDirectory, works };
}

async function runningServer(t, publicDirectory) {
  const server = createAppServer({ publicDirectory });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  const { port } = server.address();
  return { server, port, origin: `http://127.0.0.1:${port}` };
}

function rawRequest(port, pathname, method = 'GET') {
  return new Promise((resolve, reject) => {
    const request = http.request({ hostname: '127.0.0.1', port, path: pathname, method }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, headers: response.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('error', reject);
    request.end();
  });
}

test('real image files are naturally sorted; hidden, fake and linked files stay out', async t => {
  const { root, works } = await fixture(t);
  const names = ['10-кухня & <угол>.PNG', '2-пол.png', '01-ванная.png'];
  for (const name of names) await writeFile(path.join(works, name), PNG);
  await writeFile(path.join(works, '.hidden.png'), PNG);
  await writeFile(path.join(works, 'bad.jpg'), 'This is not a photograph.');
  await writeFile(path.join(works, 'wrong-extension.jpg'), PNG);
  await writeFile(path.join(works, 'README.txt'), 'Private project instructions');
  await mkdir(path.join(works, 'nested'));
  await writeFile(path.join(works, 'nested', 'photo.png'), PNG);
  await writeFile(path.join(root, 'outside.png'), PNG);
  await symlink(path.join(root, 'outside.png'), path.join(works, 'linked.png'));

  const gallery = await readGallery(works);
  assert.equal(gallery.count, 3);
  assert.deepEqual(gallery.images.map(image => image.name), ['01-ванная.png', '2-пол.png', '10-кухня & <угол>.PNG']);
  assert.equal(gallery.images[2].src, `works/${encodeURIComponent(names[0])}`);
  assert.equal(gallery.images[2].alt, 'Работа Олега');
});

test('missing folders and a symlinked works folder return an empty gallery', async t => {
  const { root, works } = await fixture(t);
  assert.deepEqual(await readGallery(path.join(root, 'missing')), { images: [], count: 0 });
  const linkedDirectory = path.join(root, 'linked-directory');
  await writeFile(path.join(works, 'real.png'), PNG);
  await symlink(works, linkedDirectory);
  assert.deepEqual(await readGallery(linkedDirectory), { images: [], count: 0 });
});

test('HTTP gallery sees uploads and removals immediately without a restart', async t => {
  const { publicDirectory, works } = await fixture(t);
  const { origin } = await runningServer(t, publicDirectory);
  let response = await fetch(`${origin}/api/works`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await response.json(), { images: [], count: 0 });

  const name = 'Ванная 01 + пол.PNG';
  await writeFile(path.join(works, name), PNG);
  response = await fetch(`${origin}/api/works`);
  const uploaded = await response.json();
  assert.equal(uploaded.count, 1);
  assert.equal(uploaded.images[0].name, name);
  const picture = await fetch(`${origin}/${uploaded.images[0].src}`);
  assert.equal(picture.status, 200);
  assert.equal(picture.headers.get('content-type'), 'image/png');
  assert.deepEqual(Buffer.from(await picture.arrayBuffer()), PNG);

  await rm(path.join(works, name));
  response = await fetch(`${origin}/api/works`);
  assert.deepEqual(await response.json(), { images: [], count: 0 });
  assert.equal((await fetch(`${origin}/${uploaded.images[0].src}`)).status, 404);
});

test('static delivery handles HEAD and refuses traversal, source files and symlinks', async t => {
  const { root, publicDirectory, works } = await fixture(t);
  await writeFile(path.join(root, 'secret.json'), '{"secret":"not-public"}');
  await writeFile(path.join(publicDirectory, '.secret.json'), '{"secret":"hidden"}');
  await writeFile(path.join(works, 'README.txt'), 'Instructions');
  await symlink(path.join(root, 'secret.json'), path.join(publicDirectory, 'linked.json'));
  await mkdir(path.join(publicDirectory, 'api'));
  await writeFile(path.join(publicDirectory, 'api', 'works.php'), '<?php /* source must never leak */');
  const { origin, port } = await runningServer(t, publicDirectory);

  const head = await fetch(`${origin}/`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.match(head.headers.get('content-type'), /text\/html/);
  assert.equal(await head.text(), '');
  assert.equal((await fetch(`${origin}/assets/site.css`)).status, 200);
  const alias = await fetch(`${origin}/api/works.php`);
  assert.equal(alias.status, 200);
  assert.deepEqual(await alias.json(), { images: [], count: 0 });

  for (const pathname of ['/../secret.json', '/%2e%2e/secret.json', '/%2e%2e%2fsecret.json', '/.secret.json', '/%2esecret.json', '/linked.json', '/works/README.txt', '/server.mjs', '/package.json']) {
    const response = await rawRequest(port, pathname);
    assert.equal(response.status, 404, pathname);
    assert.ok(!response.body.includes('not-public'), pathname);
  }
  assert.equal((await rawRequest(port, '/bad%ZZ')).status, 400);
  assert.equal((await rawRequest(port, '/%5csecret.json')).status, 400);
  assert.equal((await rawRequest(port, '/%00')).status, 400);
  const post = await rawRequest(port, '/api/works', 'POST');
  assert.equal(post.status, 405);
  assert.equal(post.headers.allow, 'GET, HEAD');
});

test('static build creates manifests and excludes PHP, documentation, symlinks and fake images', async t => {
  const { root, publicDirectory, works } = await fixture(t);
  const name = '02-стена <свет>.png';
  await writeFile(path.join(works, name), PNG);
  await writeFile(path.join(works, 'fake.jpg'), 'not an image');
  await writeFile(path.join(works, 'README.txt'), 'Project instructions');
  await writeFile(path.join(publicDirectory, '.secret.json'), '{}');
  await mkdir(path.join(publicDirectory, 'api'));
  await writeFile(path.join(publicDirectory, 'api', 'works.php'), '<?php echo 1;');
  await writeFile(path.join(root, 'outside.json'), '{}');
  await symlink(path.join(root, 'outside.json'), path.join(publicDirectory, 'linked.json'));

  const outputDirectory = path.join(root, 'dist');
  const result = await buildSite({ sourceDirectory: publicDirectory, outputDirectory });
  assert.equal(result.count, 1);
  const manifest = JSON.parse(await readFile(path.join(outputDirectory, 'works-manifest.json'), 'utf8'));
  assert.equal(manifest.images[0].name, name);
  const embedded = await readFile(path.join(outputDirectory, 'assets', 'works-manifest.js'), 'utf8');
  assert.match(embedded, /^window\.__WORKS__ = /);
  assert.ok(!embedded.includes('<свет>'));
  assert.ok(embedded.includes('\\u003cсвет>'));
  assert.deepEqual(await readdir(path.join(outputDirectory, 'works')), [name]);
  const entries = await readdir(outputDirectory, { recursive: true });
  for (const excluded of ['api/works.php', 'works/README.txt', 'works/fake.jpg', '.secret.json', 'linked.json']) {
    assert.ok(!entries.includes(excluded), excluded);
  }
  assert.ok(entries.includes('index.html'));
  assert.ok(entries.includes('assets/site.css'));
});
