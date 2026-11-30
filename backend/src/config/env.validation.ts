/*
 * Checks the environment when the API starts. A missing or unsafe setting
 * stops the app immediately with a clear message, instead of failing later
 * in front of a customer (e.g. "JWT_SECRET is too short" at boot, not
 * "anyone can forge a login token" in production).
 */

type Env = Record<string, string | undefined>;

const isUrl = (value: string, protocols: string[]) => {
  try {
    return protocols.includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

export function validateEnv(env: Env): Env {
  const errors: string[] = [];
  const production = env.NODE_ENV === 'production';
  const require = (name: string) => {
    if (!env[name]?.trim()) errors.push(`${name} is required.`);
  };

  // Always required
  require('DATABASE_URL');
  require('JWT_SECRET');

  if (env.DATABASE_URL && !isUrl(env.DATABASE_URL, ['postgres:', 'postgresql:'])) {
    errors.push('DATABASE_URL must be a postgresql:// connection string.');
  }

  const storage = env.STORAGE_DRIVER ?? 'local';
  if (!['local', 's3'].includes(storage)) {
    errors.push('STORAGE_DRIVER must be "local" or "s3".');
  }
  if (storage === 's3') {
    ['S3_BUCKET', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'].forEach(require);
  }

  if (production) {
    // A short secret can be brute-forced, letting anyone forge login tokens.
    if (env.JWT_SECRET && env.JWT_SECRET.length < 32) {
      errors.push('JWT_SECRET must be at least 32 characters in production.');
    }
    require('WEB_URL');
    require('CORS_ORIGINS');
    require('SMTP_URL');
    // Shared with the web server so rate limits count real visitors (see
    // common/client-ip-throttler.guard.ts).
    require('INTERNAL_API_SECRET');
    if (env.INTERNAL_API_SECRET && env.INTERNAL_API_SECRET.length < 32) {
      errors.push('INTERNAL_API_SECRET must be at least 32 characters in production.');
    }
    if (env.WEB_URL && !isUrl(env.WEB_URL, ['https:'])) {
      errors.push('WEB_URL must start with https:// in production.');
    }
    // Hosting platforms wipe the server's disk on every deploy: uploaded ID
    // documents would disappear. Production must use cloud storage.
    if (storage !== 's3') {
      errors.push('STORAGE_DRIVER must be "s3" in production (server disks are not permanent).');
    }
  }

  if (errors.length > 0) {
    throw new Error(`Invalid configuration:\n  - ${errors.join('\n  - ')}`);
  }
  return env;
}
