import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { classifyError, polishChunkMistralStream } from './mistral-stream';

const chatStream = vi.fn();
const clientOptions = vi.fn();
vi.mock('@mistralai/mistralai', () => ({
	Mistral: class {
		chat = { stream: chatStream };
		constructor(options: unknown) {
			clientOptions(options);
		}
	}
}));

describe('classifyError', () => {
	it('classifies statusCode 429 as rate_limit with parsed retry-after', () => {
		const err = { statusCode: 429, response: { headers: { 'retry-after': '10' } } };
		const result = classifyError(err);
		expect(result.errorType).toBe('rate_limit');
		expect(result.retryAfter).toBe(10);
	});

	it('classifies statusCode 429 without headers as rate_limit (default retry-after)', () => {
		const result = classifyError({ statusCode: 429 });
		expect(result.errorType).toBe('rate_limit');
		expect(result.retryAfter).toBe(3);
	});

	it('classifies statusCode 502 as upstream_disconnect', () => {
		expect(classifyError({ statusCode: 502 }).errorType).toBe('upstream_disconnect');
	});

	it('classifies statusCode 503 as upstream_disconnect', () => {
		expect(classifyError({ status: 503 }).errorType).toBe('upstream_disconnect');
	});

	it('classifies "HTTP 429" message as rate_limit', () => {
		const result = classifyError(new Error('HTTP 429 Too Many Requests'));
		expect(result.errorType).toBe('rate_limit');
		expect(result.retryAfter).toBe(3);
	});

	it('classifies ECONNREFUSED as upstream_disconnect', () => {
		expect(classifyError(new Error('connect ECONNREFUSED')).errorType).toBe('upstream_disconnect');
	});

	it('classifies AbortError as timeout', () => {
		expect(classifyError(new DOMException('aborted', 'AbortError')).errorType).toBe('timeout');
	});

	it('classifies a timeout message as timeout', () => {
		expect(classifyError(new Error('request timeout')).errorType).toBe('timeout');
	});

	it('classifies "Failed to fetch" as server_error', () => {
		expect(classifyError(new Error('Failed to fetch')).errorType).toBe('server_error');
	});

	it('defaults unknown errors to server_error', () => {
		expect(classifyError(new Error('iets onverwachts')).errorType).toBe('server_error');
		expect(classifyError('plain string').errorType).toBe('server_error');
	});
});

describe('polishChunkMistralStream', () => {
	beforeEach(() => {
		vi.useFakeTimers();
		chatStream.mockReset();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	async function* events(tokens: string[], options: { failAfter?: boolean; finish?: string } = {}) {
		for (const content of tokens) yield { data: { choices: [{ delta: { content } }] } };
		if (options.finish) {
			yield { data: { choices: [{ delta: { content: '' }, finishReason: options.finish }] } };
		}
		if (options.failAfter) throw Object.assign(new Error('weg'), { statusCode: 503 });
	}

	function run(received: string[]): Promise<void> {
		return (async () => {
			for await (const token of polishChunkMistralStream(
				'key',
				'tekst',
				'li',
				'model',
				null,
				0.5,
				'prompt'
			)) {
				received.push(token);
			}
		})();
	}

	it('gebruikt het EU-endpoint', async () => {
		chatStream.mockResolvedValue(events(['Hoi']));
		await run([]);
		expect(clientOptions).toHaveBeenLastCalledWith({
			apiKey: 'key',
			serverURL: 'https://api.eu.mistral.ai'
		});
	});

	it('probeert opnieuw zolang er nog niets verstuurd is', async () => {
		chatStream
			.mockRejectedValueOnce(Object.assign(new Error('druk'), { statusCode: 503 }))
			.mockResolvedValueOnce(events(['Hoi']));
		const received: string[] = [];
		const done = run(received);
		await vi.advanceTimersByTimeAsync(10_000);
		await done;
		expect(received).toEqual(['Hoi']);
	});

	it('begint niet opnieuw nadat er al tekst verstuurd is', async () => {
		chatStream.mockResolvedValue(events(['Half'], { failAfter: true }));
		const received: string[] = [];
		await expect(run(received)).rejects.toThrow('weg');
		expect(received).toEqual(['Half']);
		expect(chatStream).toHaveBeenCalledTimes(1);
	});

	it('meldt het als het model zijn maximale lengte bereikt', async () => {
		chatStream.mockResolvedValue(events(['Half'], { finish: 'length' }));
		const received: string[] = [];
		await run(received);
		expect(received.join('')).toContain('afgekapt');
	});
});
