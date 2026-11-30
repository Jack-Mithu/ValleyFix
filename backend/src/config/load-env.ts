// Loads backend/.env into process.env BEFORE any other module is evaluated
// (main.ts imports this file first). On Render/production there is no .env
// file: the platform provides real environment variables, so that's fine.
try {
  process.loadEnvFile();
} catch {
  // No .env file: rely on the environment.
}
