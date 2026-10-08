import { Injectable, Logger } from '@nestjs/common';

export interface StorageAdapter {
  put(key: string, body: Buffer, contentType?: string): Promise<string>;
  getSignedUrl?(key: string): Promise<string>;
  delete(key: string): Promise<void>;
}

/**
 * A development adapter that keeps objects in memory.
 *
 * It previously discarded the body entirely and returned a `local://` URL that
 * resolved to nothing — so a feature built on `StorageService` appeared to
 * upload successfully, and the data was simply gone. That is the wrong failure
 * for a boilerplate: whoever builds the first file-upload feature on it would
 * debug their own code before suspecting the adapter.
 *
 * Holding the bytes makes the round trip real enough to develop and test
 * against. It is deliberately not a filesystem adapter: writing to disk raises
 * questions about paths, permissions and cleanup that a real deployment answers
 * with S3 or GCS, and a half-answer would invite shipping this to production.
 *
 * Replace it with a real adapter — see `docs/NEW_PRODUCT_CHECKLIST.md`.
 */
@Injectable()
export class LocalStorageAdapter implements StorageAdapter {
  private readonly logger = new Logger(LocalStorageAdapter.name);
  private readonly objects = new Map<
    string,
    { body: Buffer; contentType?: string }
  >();

  put(key: string, body: Buffer, contentType?: string): Promise<string> {
    this.objects.set(key, { body, contentType });
    this.logger.debug(`Stored ${key} in memory (${body.byteLength} bytes)`);
    return Promise.resolve(`local://${key}`);
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  /** Exposed so tests can assert what was written rather than mocking. */
  read(key: string): Buffer | undefined {
    return this.objects.get(key)?.body;
  }
}

@Injectable()
export class StorageService {
  constructor(private readonly adapter: StorageAdapter) {}

  put(key: string, body: Buffer, contentType?: string) {
    return this.adapter.put(key, body, contentType);
  }

  delete(key: string) {
    return this.adapter.delete(key);
  }
}
