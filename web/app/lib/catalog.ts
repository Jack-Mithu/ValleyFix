// Server-only: public catalogue data (services, areas, technicians).
import { backendFetch } from "./backend";

export async function fetchCatalog<T>(path: string): Promise<T> {
  const response = await backendFetch(`/catalog${path}`);
  if (!response.ok) throw new Error(`Catalogue request failed (${response.status}).`);
  return response.json() as Promise<T>;
}
