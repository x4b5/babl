/**
 * Model configuration — single source of truth for model names in the frontend.
 *
 * The backend (Python) maintains its own copy in backend/main.py.
 * The /health endpoint exposes the backend's config as model_config,
 * which the setup-wizard uses at runtime.
 *
 * This file is used by the SvelteKit API route (runs on Vercel)
 * where the local backend is not available.
 */

/**
 * EU-endpoint van Mistral. Het standaardadres (api.mistral.ai) garandeert geen
 * verwerkingslocatie; dit adres wel. Vereist voor de belofte "data blijft in de EU".
 */
export const MISTRAL_EU_BASE_URL = 'https://api.eu.mistral.ai';

export const MISTRAL_MODELS: Record<string, string> = {
	light: 'mistral-small-latest',
	medium: 'mistral-small-latest',
	heavy: 'mistral-large-latest'
};
