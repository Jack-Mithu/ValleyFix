import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { basename, extname, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { LocalStorage, S3Storage, type FileStorage } from './storage.js';

/** identity + profile: technician applications. job: before/after photos of a booking. */
export type TechnicianUploadType = 'identity' | 'profile' | 'job';

const CONTENT_TYPES: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

const RULES: Record<
  TechnicianUploadType,
  { folder: string; label: string; extensions: string[]; maxBytes: number; tooBig: string }
> = {
  identity: {
    folder: 'identity',
    label: 'identity document',
    extensions: ['.pdf', '.jpg', '.jpeg', '.png'],
    maxBytes: 5 * 1024 * 1024,
    tooBig: 'Identity documents must be 5 MB or smaller.',
  },
  profile: {
    folder: 'profiles',
    label: 'profile picture',
    extensions: ['.jpg', '.jpeg', '.png', '.webp'],
    maxBytes: 3 * 1024 * 1024,
    tooBig: 'Profile pictures must be 3 MB or smaller.',
  },
  job: {
    folder: 'jobs',
    label: 'photo',
    extensions: ['.jpg', '.jpeg', '.png', '.webp'],
    maxBytes: 5 * 1024 * 1024,
    tooBig: 'Photos must be 5 MB or smaller.',
  },
};

/**
 * Checks the file's first bytes ("magic numbers"), not just its name, so a
 * web page or script renamed to "photo.png" is rejected.
 */
function looksLike(extension: string, data: Buffer) {
  const starts = (...bytes: number[]) => bytes.every((b, i) => data[i] === b);
  switch (extension) {
    case '.pdf':
      return data.subarray(0, 5).toString('latin1') === '%PDF-';
    case '.png':
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case '.jpg':
    case '.jpeg':
      return starts(0xff, 0xd8, 0xff);
    case '.webp':
      return data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP';
    default:
      return false;
  }
}

// Only keys we generated ourselves can ever be read or deleted.
const KEY = /^(identity|profiles|jobs)\/[0-9a-f-]{36}\.(pdf|png|jpe?g|webp)$/;

@Injectable()
export class UploadsService {
  private readonly storage: FileStorage;

  constructor(config: ConfigService) {
    this.storage =
      config.get<string>('STORAGE_DRIVER') === 's3'
        ? new S3Storage(config.getOrThrow<string>('S3_BUCKET'), {
            region: config.getOrThrow<string>('S3_REGION'),
            endpoint: config.get<string>('S3_ENDPOINT'),
            accessKeyId: config.getOrThrow<string>('S3_ACCESS_KEY_ID'),
            secretAccessKey: config.getOrThrow<string>('S3_SECRET_ACCESS_KEY'),
            forcePathStyle: config.get<string>('S3_FORCE_PATH_STYLE') === 'true',
          })
        : new LocalStorage(resolve(process.cwd(), 'uploads', 'technicians'));
  }

  /** Validates and stores a technician upload (application files or job photos). Returns the key saved in the database. */
  async saveTechnicianFile(file: Express.Multer.File, type: TechnicianUploadType): Promise<{ key: string }> {
    if (!file || !Buffer.isBuffer(file.buffer)) {
      throw new BadRequestException('A valid file is required.');
    }

    const rules = RULES[type];
    const extension = extname(basename(file.originalname)).toLowerCase();

    if (!rules.extensions.includes(extension) || !looksLike(extension, file.buffer)) {
      throw new BadRequestException(`Unsupported ${rules.label} format. Please use ${rules.extensions.join(', ')}.`);
    }
    if (file.size > rules.maxBytes) {
      throw new BadRequestException(rules.tooBig);
    }

    const key = `${rules.folder}/${randomUUID()}${extension}`;
    await this.storage.put(key, file.buffer, CONTENT_TYPES[extension]);
    return { key };
  }

  /** Opens a stored file for streaming to an (already authorised) viewer. */
  async open(key: string): Promise<{ stream: Readable; contentType: string }> {
    if (!KEY.test(key)) throw new NotFoundException('File not found.');
    try {
      const stream = await this.storage.open(key);
      return { stream, contentType: CONTENT_TYPES[extname(key)] ?? 'application/octet-stream' };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new NotFoundException('File not found.');
      throw error;
    }
  }

  async delete(key: string): Promise<void> {
    if (!KEY.test(key)) return;
    await this.storage.delete(key);
  }
}
