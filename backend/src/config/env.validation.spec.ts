import { validateEnv } from './env.validation.js';

const dev = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/valleyfix',
  JWT_SECRET: 'dev-secret',
};

const production = {
  ...dev,
  NODE_ENV: 'production',
  JWT_SECRET: 'x'.repeat(48),
  WEB_URL: 'https://valleyfix.vercel.app',
  CORS_ORIGINS: 'https://valleyfix.vercel.app',
  SMTP_URL: 'smtp://user:pass@sandbox.smtp.mailtrap.io:2525',
  INTERNAL_API_SECRET: 'i'.repeat(48),
  STORAGE_DRIVER: 's3',
  S3_BUCKET: 'valleyfix-uploads',
  S3_REGION: 'auto',
  S3_ACCESS_KEY_ID: 'key',
  S3_SECRET_ACCESS_KEY: 'secret',
};

describe('validateEnv', () => {
  it('accepts a minimal development setup', () => {
    expect(() => validateEnv(dev)).not.toThrow();
  });

  it('accepts a complete production setup', () => {
    expect(() => validateEnv(production)).not.toThrow();
  });

  it('lists every missing setting at once', () => {
    expect(() => validateEnv({})).toThrow(/DATABASE_URL is required[\s\S]*JWT_SECRET is required/);
  });

  it('rejects unsafe production settings', () => {
    expect(() => validateEnv({ ...production, JWT_SECRET: 'short' })).toThrow('at least 32 characters');
    expect(() => validateEnv({ ...production, WEB_URL: 'http://valleyfix.vercel.app' })).toThrow('https://');
    expect(() => validateEnv({ ...production, STORAGE_DRIVER: 'local' })).toThrow('must be "s3" in production');
  });

  it('requires bucket credentials when using cloud storage', () => {
    expect(() => validateEnv({ ...dev, STORAGE_DRIVER: 's3' })).toThrow('S3_BUCKET is required');
  });
});
