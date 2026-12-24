import { describe, it, expect, vi, beforeEach } from 'vitest';
import { POST } from './+server';
import { polishChunkMistralStream } from '$lib/utils/mistral-stream';

vi.mock('$env/dynamic/private', () => ({ env: { MISTRAL_API_KEY: 'test-key' } }));
vi.mock('$lib/utils/mistral-stream', async (original) => ({
	...(await original<typeof import('$lib/utils/mistral-stream')>()),
	polishChunkMistralStream: vi.fn()
}));

const LONG_TEXT = Array.from(
	{ length: 400 },
	(_, i) => `Dit is zin nummer ${i} van het gesprek.`
).join(' ');

async function polish(body: Record<string, unknown>): Promise<string> {
	const request = new Request('http://localhost/api/polish', {
		method: 'POST',
		body: JSON.stringify({ language: 'li', ...body })
	});
	const resp = await POST({ request } as Parameters<typeof POST>[0]);
	const events = (await resp.text())
		.split('\n')
		.filter((line) => line.startsWith('data: '))
		.map((line) => JSON.parse(line.slice(6)));
	expect(events.at(-1).type).toBe('done');
	return events
		.filter((e) => e.type === 'token')
		.map((e) => e.text)
		.join('');
}

describe('POST /api/polish', () => {
	const polishChunk = vi.mocked(polishChunkMistralStream);

	beforeEach(() => {
		let n = 0;
		polishChunk.mockReset();
		polishChunk.mockImplementation(async function* () {
			n++;
			yield 'Alinea ';
			yield `${n}.`;
		});
	});

	it('vat een lange opname in één keer samen', async () => {
		expect(await polish({ text: LONG_TEXT, report_length: 'samenvatting' })).toBe('Alinea 1.');
		expect(polishChunk).toHaveBeenCalledTimes(1);
		expect(polishChunk.mock.calls[0][1]).toBe(LONG_TEXT);
	});

	it('knipt een lang verslag in blokken met witregels, zonder dubbele zinnen', async () => {
		expect(await polish({ text: LONG_TEXT, report_length: 'verslaglegging' })).toBe(
			'Alinea 1.\n\nAlinea 2.\n\nAlinea 3.'
		);
		expect(polishChunk.mock.calls.map((call) => call[1]).join(' ')).toBe(LONG_TEXT);
		expect(polishChunk.mock.calls[0][4]).toBeNull();
		expect(LONG_TEXT).toContain(polishChunk.mock.calls[1][4]);
	});

	it('vraagt het model om platte tekst', async () => {
		await polish({ text: 'Ich bin dao.' });
		const systemPrompt = polishChunk.mock.calls[0][6];
		expect(systemPrompt).not.toContain('"polished"');
		expect(systemPrompt).not.toContain('OUTPUT FORMAT');
	});
});
