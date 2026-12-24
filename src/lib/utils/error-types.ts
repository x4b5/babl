export type ErrorType =
	| 'rate_limit'
	| 'timeout'
	| 'upstream_disconnect'
	| 'network_error'
	| 'server_error'
	| 'mic_denied'
	| 'ollama_model_missing'
	| 'ollama_unavailable';

export const ERROR_MESSAGES: Record<ErrorType, string> = {
	rate_limit: 'Overbelast. Even geduld.',
	timeout: 'Er kwam te lang geen antwoord. Probeer het opnieuw of kies een korter fragment.',
	upstream_disconnect: 'De dienst is even niet bereikbaar. Probeer het zo opnieuw.',
	network_error: 'Geen internetverbinding. Controleer je verbinding en probeer opnieuw.',
	server_error: 'Verwerking niet gelukt — probeer opnieuw.',
	mic_denied:
		'Microfoontoegang is geweigerd. Klik op het slotje in je adresbalk en zet "Microfoon" op "Toestaan".',
	ollama_model_missing:
		'Het benodigde AI-model is niet geïnstalleerd. Download het via de installatiewizard.',
	ollama_unavailable: 'Ollama is niet bereikbaar. Start de Ollama app.'
};

/** Rate limit message with countdown — per D-01, D-02, D-09 */
export function rateLimitMessage(seconds: number): string {
	return `Overbelast. Wacht ${seconds}s...`;
}

/** Final rate limit message after max retries exhausted */
export const RATE_LIMIT_EXHAUSTED = 'Nog steeds overbelast. Probeer later handmatig.';
