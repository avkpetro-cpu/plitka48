import { constants } from 'node:fs';
import { lstat, open, readdir } from 'node:fs/promises';
import path from 'node:path';

export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif']);
const naturalOrder = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' });

function compareNames(left, right) {
  return naturalOrder.compare(left.name, right.name)
    || (left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
}

function matchesImageHeader(buffer, extension) {
  if (extension === '.jpg' || extension === '.jpeg') {
    return buffer.length >= 16
      && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (extension === '.png') {
    return buffer.length >= 24
      && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      && buffer.toString('ascii', 12, 16) === 'IHDR'
      && buffer.readUInt32BE(16) > 0 && buffer.readUInt32BE(20) > 0;
  }
  if (extension === '.webp') {
    return buffer.length >= 20
      && buffer.toString('ascii', 0, 4) === 'RIFF'
      && buffer.toString('ascii', 8, 12) === 'WEBP'
      && ['VP8 ', 'VP8L', 'VP8X'].includes(buffer.toString('ascii', 12, 16));
  }
  if (extension === '.avif') {
    if (buffer.length < 24 || buffer.toString('ascii', 4, 8) !== 'ftyp') return false;
    const boxSize = buffer.readUInt32BE(0);
    if (boxSize < 24 || boxSize > buffer.length) return false;
    const brands = [buffer.toString('ascii', 8, 12)];
    for (let offset = 16; offset + 4 <= boxSize; offset += 4) {
      brands.push(buffer.toString('ascii', offset, offset + 4));
    }
    return brands.some(brand => brand === 'avif' || brand === 'avis');
  }
  return false;
}

/**
 * Check magic bytes so a text file renamed to .jpg does not become a gallery
 * item. This is format detection, not a full image decoder or an upload API.
 */
async function isImage(filePath, extension) {
  let handle;
  try {
    handle = await open(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW || 0));
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size === 0) return false;
    const buffer = Buffer.alloc(Math.min(stat.size, 4096));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return matchesImageHeader(buffer.subarray(0, bytesRead), extension);
  } catch {
    // A photograph may still be uploading or may have just been removed.
    return false;
  } finally {
    await handle?.close();
  }
}

/** Read the real folder again on every call; never maintain a stale index. */
export async function readGallery(worksDirectory) {
  let entries;
  try {
    const directoryStat = await lstat(worksDirectory);
    if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) {
      return { images: [], count: 0 };
    }
    entries = await readdir(worksDirectory, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { images: [], count: 0 };
    throw error;
  }

  const images = [];
  for (const entry of entries.sort(compareNames)) {
    const extension = path.extname(entry.name).toLowerCase();
    if (entry.name.startsWith('.') || !entry.isFile() || !IMAGE_EXTENSIONS.has(extension)) continue;
    if (!await isImage(path.join(worksDirectory, entry.name), extension)) continue;
    images.push({
      src: `works/${encodeURIComponent(entry.name)}`,
      alt: 'Работа Олега',
      name: entry.name,
    });
  }
  return { images, count: images.length };
}
