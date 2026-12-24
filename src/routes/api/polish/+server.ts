import { env } from '$env/dynamic/private';
import type { RequestHandler } from './$types';
import { MISTRAL_MODELS } from '$lib/config/models';
import { getSystemPrompt } from '$lib/config/prompts';
import { formatGlossary, formatFewShotExamples } from '$lib/config/glossary';
import { classifyError, polishChunkMistralStream } from '$lib/utils/mistral-stream';
import { checkBudget, recordUsage } from '$lib/server/budget';
import { splitIntoChunks, lastWords } from '$lib/server/polish-parsing';

export const config = {
	maxDuration: 300
};

/** Woorden per blok bij een verslag. Een samenvatting gaat altijd in één keer. */
const REPORT_CHUNK_WORDS = 1500;
/** Woorden uit het vorige blok die het model als aanloop meekrijgt. */
const PRECEDING_WORDS = 100;
/** Levensteken tijdens wachten op Mistral, zodat de browser niet denkt dat het vastloopt. */
const KEEPALIVE_MS = 10_000;

export const POST: RequestHandler = async ({ request }) => {
	const maxTranscriptions = parseInt(env.DAILY_BUDGET_MAX_TRANSCRIPTIONS || '50', 10);
	const maxPolishing = parseInt(env.DAILY_BUDGET_MAX_POLISHING || '100', 10);
	const budget = checkBudget('polishing', { maxTranscriptions, maxPolishing });

	if (!budget.allowed) {
		return new Response(
			JSON.stringify({
				error: 'Dagelijks limiet bereikt. Probeer het morgen opnieuw.',
				error_type: 'rate_limit',
				remaining: 0
			}),
			{ status: 429, headers: { 'Content-Type': 'application/json' } }
		);
	}

	const apiKey = env.MISTRAL_API_KEY;
	if (!apiKey) {
		return new Response(JSON.stringify({ error: 'Mistral API key not configured' }), {
			status: 400,
			headers: { 'Content-Type': 'application/json' }
		});
	}

	let body: Record<string, unknown>;
	try {
		body = await request.json();
	} catch {
		return new Response(JSON.stringify({ error: 'Invalid JSON body' }), {
			status: 400,
			headers: { 'Content-Type': 'application/json' }
		});
	}

	const {
		text,
		language = 'nl',
		temperature = 0.5,
		report_length = 'samenvatting',
		region = 'limburgs',
		speaker_labels,
		subject
	} = body as {
		text?: string;
		language?: string;
		temperature?: number;
		report_length?: string;
		region?: string;
		speaker_labels?: Record<string, string>;
		subject?: string;
	};

	if (!text || typeof text !== 'string' || text.trim().length === 0) {
		return new Response(JSON.stringify({ polished: '' }), {
			headers: { 'Content-Type': 'application/json' }
		});
	}

	const MAX_TEXT_LENGTH = 50_000;
	if (text.length > MAX_TEXT_LENGTH) {
		return new Response(
			JSON.stringify({
				error: `Tekst te lang (${text.length} tekens, max ${MAX_TEXT_LENGTH})`,
				error_type: 'server_error'
			}),
			{ status: 400, headers: { 'Content-Type': 'application/json' } }
		);
	}

	let systemPrompt = getSystemPrompt(report_length, speaker_labels, subject);
	if (language === 'li') {
		const glossaryText = formatGlossary(region);
		if (glossaryText) {
			systemPrompt += '\n\n' + glossaryText;
		}
		const examplesText = formatFewShotExamples(region);
		if (examplesText) {
			systemPrompt += '\n\n' + examplesText;
		}
	}
	const mistralModel = MISTRAL_MODELS['heavy'];
	const chunks =
		report_length === 'verslaglegging' ? splitIntoChunks(text, REPORT_CHUNK_WORDS) : [text.trim()];

	recordUsage('polishing');

	let cancelled = false;
	const stream = new ReadableStream({
		async start(controller) {
			const encoder = new TextEncoder();
			const enqueue = (line: string) => {
				if (!cancelled) controller.enqueue(encoder.encode(line));
			};
			const send = (data: Record<string, unknown>) => enqueue(`data: ${JSON.stringify(data)}\n\n`);
			const keepalive = setInterval(() => enqueue(': ping\n\n'), KEEPALIVE_MS);

			try {
				for (const [i, chunk] of chunks.entries()) {
					if (i > 0) send({ type: 'token', text: '\n\n' });
					const tokens = polishChunkMistralStream(
						apiKey,
						chunk,
						language,
						mistralModel,
						i > 0 ? lastWords(chunks[i - 1], PRECEDING_WORDS) : null,
						temperature,
						systemPrompt
					);
					for await (const token of tokens) {
						if (cancelled) return;
						send({ type: 'token', text: token });
					}
				}
				send({
					type: 'done',
					ai_metadata: {
						generated_by_ai: true,
						provider: 'mistral',
						model: mistralModel,
						prompt_version: 'v1.0'
					}
				});
			} catch (e) {
				const errMsg = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
				console.error('[polish] Mistral error:', errMsg);
				const classified = classifyError(e);
				send({
					type: 'error',
					error_type: classified.errorType,
					message: 'Polijsten mislukt.',
					...(classified.retryAfter !== undefined && { retry_after: classified.retryAfter })
				});
			} finally {
				clearInterval(keepalive);
				if (!cancelled) controller.close();
			}
		},
		cancel() {
			// Gebruiker annuleerde: stop met tokens ophalen
			cancelled = true;
		}
	});

	return new Response(stream, {
		headers: {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache',
			'X-Accel-Buffering': 'no'
		}
	});
};
