import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UploadsService } from './uploads.service.js';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n%test\n');

const file = (originalname: string, buffer: Buffer) =>
  ({ originalname, buffer, size: buffer.length }) as Express.Multer.File;

describe('UploadsService (local storage)', () => {
  let dir: string;
  let previousCwd: string;
  let uploads: UploadsService;

  beforeEach(async () => {
    // Work in a throwaway folder so tests never touch real uploads.
    dir = await mkdtemp(join(tmpdir(), 'vf-uploads-'));
    previousCwd = process.cwd();
    process.chdir(dir);
    uploads = new UploadsService({ get: () => undefined } as unknown as ConfigService);
  });

  afterEach(async () => {
    process.chdir(previousCwd);
    await rm(dir, { recursive: true, force: true });
  });

  it('stores a real image and reads it back', async () => {
    const { key } = await uploads.saveTechnicianFile(file('me.png', PNG), 'profile');
    expect(key).toMatch(/^profiles\/[0-9a-f-]{36}\.png$/);

    const { stream, contentType } = await uploads.open(key);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(PNG)).toBe(true);
    expect(contentType).toBe('image/png');
  });

  it('accepts a real PDF as an identity document', async () => {
    const { key } = await uploads.saveTechnicianFile(file('id.pdf', PDF), 'identity');
    expect(key).toMatch(/^identity\/.+\.pdf$/);
  });

  it('rejects a web page renamed to .png (checks the content, not the name)', async () => {
    const fake = file('photo.png', Buffer.from('<html><script>alert(1)</script></html>'));
    await expect(uploads.saveTechnicianFile(fake, 'profile')).rejects.toThrow(BadRequestException);
  });

  it('rejects disallowed types and oversized files', async () => {
    await expect(uploads.saveTechnicianFile(file('id.pdf', PDF), 'profile')).rejects.toThrow('Unsupported');
    const huge = file('big.png', Buffer.concat([PNG, Buffer.alloc(4 * 1024 * 1024)]));
    await expect(uploads.saveTechnicianFile(huge, 'profile')).rejects.toThrow('3 MB');
  });

  it('refuses to open anything that is not one of our own keys', async () => {
    for (const key of ['../../.env', 'identity/../../.env', 'profiles/x.png', '/etc/passwd']) {
      await expect(uploads.open(key)).rejects.toThrow(NotFoundException);
    }
  });

  it('reports a missing file as not found', async () => {
    await expect(uploads.open('profiles/00000000-0000-0000-0000-000000000000.png')).rejects.toThrow(NotFoundException);
  });
});
