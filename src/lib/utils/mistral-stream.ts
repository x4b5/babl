/**
 * Mistral API streaming helpers — error classification, retry logic, and streaming.
 */

import type { ErrorType } from '$lib/utils/error-types';
import { MISTRAL_EU_BASE_URL } from '$lib/config/models';

export function classifyError(e: unknown): { errorType: ErrorType; retryAfter?: number } {
	if (e && typeof e === 'object') {
		const statusCode =
			(e as Record<string, unknown>).statusCode ??
			(e as Record<string, unknown>).status ??
			((e as Record<string, unknown>).response as Record<string, unknown> | undefined)?.status;

		if (statusCode === 429) {
			const headers = (
				(e as Record<string, unknown>).response as Record<string, unknown> | undefined
			)?.headers;
			const retryAfter = parseRetryAfter(headers);
			return { errorType: 'rate_limit', retryAfter };
		}
		if (statusCode === 502 || statusCode === 503) {
			return { errorType: 'upstream_disconnect' };
		}
	}

	const msg = e instanceof Error ? e.message : String(e);

	if (msg.includes('429') || msg.toLowerCase().includes('rate limit')) {
		return { errorType: 'rate_limit', retryAfter: 3 };
	}
	if (msg.includes('502') || msg.includes('503') || msg.includes('ECONNREFUSED')) {
		return { errorType: 'upstream_disconnect' };
	}
	if (e instanceof DOMException && e.name === 'AbortError') {
		return { errorType: 'timeout' };
	}
	if (msg.toLowerCase().includes('timeout')) {
		return { errorType: 'timeout' };
	}
	if (
		msg.includes('Failed to fetch') ||
		msg.includes('NetworkError') ||
		msg.includes('ENOTFOUND')
	) {
		return { errorType: 'server_error' };
	}

	return { errorType: 'server_error' };
}

function parseRetryAfter(headers: unknown): number {
	if (!headers || typeof headers !== 'object') return 3;
	const h = headers as Record<string, string>;
	const val = h['retry-after'] || h['Retry-After'] || '';
	if (!val) return 3;

	const asInt = parseInt(val, 10);
	if (!isNaN(asInt)) return Math.max(1, asInt);

	try {
		const retryDate = new Date(val);
		const delta = Math.ceil((retryDate.getTime() - Date.now()) / 1000);
		return Math.max(1, delta);
	} catch {
		return 3;
	}
}

function buildMistralPrompt(
	chunk: string,
	detectedLang: string,
	precedingText: string | null
): string {
	if (precedingText) {
		return (
			`[Taal: ${detectedLang}]\n\n` +
			`VOORAFGAANDE TEKST (alleen ter referentie, NIET verwerken):\n${precedingText}\n\n` +
			`VERWERK ALLEEN DIT FRAGMENT:\n${chunk}`
		);
	}
	return `[Taal: ${detectedLang}]\n\n${chunk}`;
}

const TRUNCATED_NOTICE =
	'\n\n[Let op: deze tekst is afgekapt omdat het model zijn maximale lengte bereikte.]';

export async function* polishChunkMistralStream(
	apiKey: string,
	chunk: string,
	detectedLang: string,
	mistralModel: string,
	precedingText: string | null,
	temperature: number,
	systemPrompt: string
): AsyncGenerator<string> {
	const { Mistral } = await import('@mistralai/mistralai');
	const client = new Mistral({ apiKey, serverURL: MISTRAL_EU_BASE_URL });
	const userPrompt = buildMistralPrompt(chunk, detectedLang, precedingText);
	const wordCount = chunk.split(/\s+/).length;
	// Ruim bemeten: Nederlands kost al gauw 2 tokens per woord en afkappen is erger dan ruimte over
	const maxTokens = Math.max(1024, wordCount * 3);

	const maxAttempts = 5;
	let hasYielded = false;
	for (let attempt = 0; attempt < maxAttempts; attempt++) {
		try {
			const stream = await client.chat.stream({
				model: mistralModel,
				messages: [
					{ role: 'system', content: systemPrompt },
					{ role: 'user', content: userPrompt }
				],
				temperature,
				maxTokens
			});

			for await (const event of stream) {
				const choice = event.data.choices[0];
				const token = choice?.delta?.content;
				if (token && typeof token === 'string') {
					hasYielded = true;
					yield token;
				}
				if (choice?.finishReason === 'length') yield TRUNCATED_NOTICE;
			}
			return;
		} catch (e) {
			const classified = classifyError(e);
			// Niet opnieuw beginnen als er al tekst verstuurd is: dan komt alles dubbel in beeld
			const isRetryable =
				!hasYielded &&
				(classified.errorType === 'rate_limit' || classified.errorType === 'upstream_disconnect');

			if (isRetryable && attempt < maxAttempts - 1) {
				const backoff = Math.min(30, Math.pow(2, attempt)) + Math.random() * 2;
				const wait = classified.retryAfter ? Math.max(backoff, classified.retryAfter) : backoff;
				await new Promise((r) => setTimeout(r, wait * 1000));
			} else {
				throw e;
			}
		}
	}
}
