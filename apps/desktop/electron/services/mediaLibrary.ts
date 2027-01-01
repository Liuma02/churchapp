import type { MediaItem } from '@studio/shared';
import { protocol } from 'electron';
import { randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, rm, stat } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { parseRange } from './range';

export const MEDIA_SCHEME = 'studio-media';
export const MEDIA_EXTENSIONS = {
  image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'],
  video: ['mp4', 'webm', 'mov', 'm4v', 'mkv'],
  audio: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus'],
} as const;
const TYPES: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp', avif: 'image/avif',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/webm',
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac', opus: 'audio/ogg',
};

/** Must run before the application is ready. */
export function registerMediaScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true } }]);
}

/** Copies media into the data folder, so a service still works when the original is moved or its drive removed. */
export class MediaLibrary {
  constructor(private readonly folder: string, private readonly find: (host: string, name: string) => string | null) {}

  /** Serves files by library id, `studio-media://library/12`, and the two files of the person detector. Pages never see or choose a path. */
  serve(): void {
    protocol.handle(MEDIA_SCHEME, async (request) => {
      const url = new URL(request.url);
      const path = this.find(url.host, url.pathname.slice(1));
      const headers = { 'access-control-allow-origin': '*', 'accept-ranges': 'bytes', 'cache-control': 'no-store' };
      if (!path) return new Response(null, { status: 404, headers });
      try {
        const { size } = await stat(path);
        const range = parseRange(request.headers.get('range'), size);
        if (range === null) return new Response(null, { status: 416, headers: { ...headers, 'content-range': `bytes */${size}` } });
        const { start, end } = range ?? { start: 0, end: size - 1 };
        const type = TYPES[extname(path).slice(1).toLowerCase()] ?? 'application/octet-stream';
        const body = size === 0 ? null : (Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream);
        return new Response(body, { status: range ? 206 : 200, headers: { ...headers, 'content-type': type, 'content-length': String(size === 0 ? 0 : end - start + 1), ...(range ? { 'content-range': `bytes ${start}-${end}/${size}` } : {}) } });
      } catch { return new Response(null, { status: 404, headers }); }
    });
  }

  path(item: Pick<MediaItem, 'fileName'>): string { return join(this.folder, item.fileName); }

  async copyIn(source: string): Promise<{ name: string; kind: MediaItem['kind']; fileName: string; originalName: string; sizeBytes: number }> {
    const extension = extname(source).slice(1).toLowerCase();
    const kind = (Object.keys(MEDIA_EXTENSIONS) as Array<MediaItem['kind']>).find((k) => (MEDIA_EXTENSIONS[k] as readonly string[]).includes(extension));
    if (!kind) throw new Error(`${basename(source)} is not a supported image, video or audio file.`);
    await mkdir(this.folder, { recursive: true });
    const fileName = `${randomUUID()}.${extension}`;
    const target = join(this.folder, fileName);
    try {
      await copyFile(source, target);
      const { size } = await stat(target);
      const originalName = basename(source);
      return { name: basename(source, extname(source)).slice(0, 120).trim() || 'Untitled', kind, fileName, originalName: originalName.slice(-300), sizeBytes: size };
    } catch (error) {
      await rm(target, { force: true });
      throw (error as NodeJS.ErrnoException).code === 'ENOSPC' ? new Error('There is not enough disk space to copy that file.') : error;
    }
  }

  async remove(item: Pick<MediaItem, 'fileName'>): Promise<void> { await rm(this.path(item), { force: true, maxRetries: 5, retryDelay: 100 }); }
}
