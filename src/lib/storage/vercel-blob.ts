import { del, head, put } from '@vercel/blob';
import {
  prefixForScope,
  type StorageAdapter,
  type StoredObject,
  type UploadRequest,
  type UploadScope,
  type WrittenObject,
} from './types';

/** The default. The file reaches us first, and we hand it to the store. */
export const vercelBlobAdapter: StorageAdapter = {
  provider: 'VERCEL_BLOB',

  prefixFor(scope: UploadScope): string {
    return prefixForScope(scope);
  },

  async write(file: UploadRequest): Promise<WrittenObject> {
    // addRandomSuffix keeps two candidates' "resume.pdf" apart. The store is
    // public, which is how the existing files are served; the paths are
    // unguessable, and only a signed-in employer or admin is ever given one.
    const blob = await put(`${file.prefix}/${Date.now()}-${file.fileName}`, file.body, {
      access: 'public',
      contentType: file.contentType,
      addRandomSuffix: true,
    });
    return {
      url: blob.url,
      pathname: blob.pathname,
      contentType: blob.contentType ?? file.contentType,
      byteSize: file.body.size,
    };
  },

  async describe(url: string): Promise<StoredObject> {
    const meta = await head(url);
    return {
      pathname: meta.pathname,
      contentType: meta.contentType ?? 'application/octet-stream',
      byteSize: meta.size,
    };
  },

  async read(url: string): Promise<ArrayBuffer> {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Could not download the file (${res.status}).`);
    }
    return res.arrayBuffer();
  },

  async remove(urls: string[]): Promise<void> {
    if (urls.length > 0) await del(urls);
  },
};
