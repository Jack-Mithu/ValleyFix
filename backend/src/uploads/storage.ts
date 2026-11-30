import { createReadStream } from 'node:fs';
import { access, mkdir, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve, sep } from 'node:path';
import type { Readable } from 'node:stream';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';

/*
 * Where uploaded files live. Two interchangeable drivers:
 *  - LocalStorage: a folder on this computer (development).
 *  - S3Storage: any S3-compatible bucket - Cloudflare R2, Backblaze B2,
 *    AWS S3 (staging/production, because hosting platforms wipe their disks).
 * The bucket must be PRIVATE: files are only ever served through the API,
 * which checks who is asking (ID documents are super-admin only).
 */
export interface FileStorage {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Throws NotFound-style error ("ENOENT") if missing. */
  open(key: string): Promise<Readable>;
  delete(key: string): Promise<void>;
}

export class LocalStorage implements FileStorage {
  constructor(private readonly root: string) {}

  private path(key: string) {
    // Keys are validated by UploadsService; this is a second line of defence.
    const absolute = resolve(this.root, key);
    if (!absolute.startsWith(this.root + sep)) throw new Error('Invalid storage key');
    return absolute;
  }

  async put(key: string, body: Buffer) {
    const path = this.path(key);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, body, { flag: 'wx' });
  }

  async open(key: string) {
    const path = this.path(key);
    await access(path); // throws ENOENT if missing
    return createReadStream(path);
  }

  async delete(key: string) {
    try {
      await unlink(this.path(key));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

export class S3Storage implements FileStorage {
  private readonly client: S3Client;

  constructor(
    private readonly bucket: string,
    options: { region: string; endpoint?: string; accessKeyId: string; secretAccessKey: string; forcePathStyle?: boolean },
    private readonly prefix = 'technicians/',
  ) {
    this.client = new S3Client({
      region: options.region,
      endpoint: options.endpoint || undefined,
      forcePathStyle: options.forcePathStyle,
      credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey },
    });
  }

  async put(key: string, body: Buffer, contentType: string) {
    await this.client.send(
      new PutObjectCommand({ Bucket: this.bucket, Key: this.prefix + key, Body: body, ContentType: contentType }),
    );
  }

  async open(key: string) {
    try {
      const result = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: this.prefix + key }));
      return result.Body as Readable;
    } catch (error) {
      const name = (error as { name?: string }).name;
      if (name === 'NoSuchKey' || name === 'NotFound') {
        throw Object.assign(new Error('File not found'), { code: 'ENOENT' });
      }
      throw error;
    }
  }

  async delete(key: string) {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.prefix + key }));
  }
}
