import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DELETE } from './+server';

const deleteTranscript = vi.fn();

vi.mock('$env/dynamic/private', () => ({ env: { ASSEMBLYAI_API_KEY: 'test-key' } }));
vi.mock('assemblyai', () => ({
	AssemblyAI: class {
		transcripts = { delete: deleteTranscript };
	}
}));

function callDelete(id: string): Promise<Response> {
	return Promise.resolve(DELETE({ params: { id } } as Parameters<typeof DELETE>[0]));
}

describe('DELETE /api/transcribe-api/[id]', () => {
	beforeEach(() => {
		deleteTranscript.mockReset();
	});

	it('wist de transcriptie bij AssemblyAI', async () => {
		deleteTranscript.mockResolvedValue({});
		const resp = await callDelete('abc-123');
		expect(deleteTranscript).toHaveBeenCalledWith('abc-123');
		expect(resp.status).toBe(204);
	});

	it('weigert een ongeldig id', async () => {
		const resp = await callDelete('../account');
		expect(deleteTranscript).not.toHaveBeenCalled();
		expect(resp.status).toBe(400);
	});

	it('meldt een mislukte verwijdering', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		deleteTranscript.mockImplementation(async () => {
			throw new Error('processing');
		});
		expect((await callDelete('abc-123')).status).toBe(502);
	});
});
