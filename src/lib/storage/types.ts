/**
 * Where candidate documents live.
 *
 * The client asked for storage to be configurable so a customer can keep
 * their candidates' resumes in their own bucket rather than ours - not today,
 * but without a rewrite when they ask. So the provider sits behind this
 * interface and the rest of the application never names Vercel Blob.
 *
 * Only the Vercel Blob adapter exists. This interface is the contract an S3
 * or Supabase one would have to meet, and it is deliberately small: a browser
 * upload needs permission to write to one path, and a reader needs to be told
 * what is actually there.
 */

export type StorageProvider = 'VERCEL_BLOB' | 'S3';

/** Who is uploading, which decides where the file may land. */
export type UploadScope =
  | { kind: 'tenant'; clientAccountId: string }
  | { kind: 'practice' }
  | { kind: 'intake' }
  | { kind: 'admin' };

export type StoredObject = {
  pathname: string;
  contentType: string;
  byteSize: number;
};

/** A stored object, plus where it can be fetched from. */
export type WrittenObject = StoredObject & { url: string };

/** One file to store. Everything here has already been checked by the caller. */
export type UploadRequest = {
  /** The folder it may land in. From prefixFor, never from the browser. */
  prefix: string;
  /** A safe file name: no separators, no leading dot, no traversal. */
  fileName: string;
  contentType: string;
  body: Blob;
};

/**
 * What is behind this interface, and what is not.
 *
 * Reading is: describing an object and fetching its bytes both go through the
 * adapter, so nothing outside src/lib/storage knows which provider is in use.
 *
 * Writing is too, now that the file arrives at our own server rather than
 * going from the browser to the provider. The adapter is handed a checked
 * file and the folder it may land in, and answers with where it put it. That
 * is a shape any provider can meet, which the previous browser-upload token
 * was not: it paired one vendor's client call with one vendor's handler.
 *
 * Admin media uploads (logos, backdrops) still write directly. They are not
 * candidate data, which is what the configurable routing is for.
 */
export interface StorageAdapter {
  readonly provider: StorageProvider;

  /**
   * The folder this caller may write to. Returned rather than accepted, so a
   * browser cannot nominate someone else's folder - every adapter has to
   * derive it from the scope alone.
   */
  prefixFor(scope: UploadScope): string;

  /**
   * Stores one file under the given prefix and says where it landed.
   *
   * The adapter makes the name unique, so two candidates uploading
   * "resume.pdf" cannot overwrite one another. Callers pass a prefix they got
   * from prefixFor, never one the browser chose.
   */
  write(file: UploadRequest): Promise<WrittenObject>;

  /** What storage says is at this URL. Throws if there is nothing. */
  describe(url: string): Promise<StoredObject>;

  /** Fetches the bytes, for text extraction. */
  read(url: string): Promise<ArrayBuffer>;

  /**
   * Deletes the files. Used when a candidate is deleted, so their CV does not
   * outlive the record that pointed at it.
   */
  remove(urls: string[]): Promise<void>;
}

/**
 * Paths are part of the contract, not an implementation detail: the tenant
 * owning a file has to be readable from where it sits, so an object can be
 * attributed, audited and deleted without consulting the database.
 */
export function prefixForScope(scope: UploadScope): string {
  switch (scope.kind) {
    case 'tenant':
      return `tenants/${scope.clientAccountId}/resumes`;
    case 'practice':
      return 'practice/resumes';
    case 'admin':
      return 'admin/resumes';
    case 'intake':
      return 'intake/resumes';
  }
}
