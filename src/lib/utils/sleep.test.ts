import { describe, it, expect } from 'vitest';
import { sleep } from './sleep';

describe('sleep', () => {
	it('wacht en gaat dan verder', async () => {
		await expect(sleep(1, new AbortController().signal)).resolves.toBeUndefined();
	});

	it('stopt meteen bij annuleren', async () => {
		const controller = new AbortController();
		const waiting = sleep(60_000, controller.signal);
		controller.abort();
		await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
		await expect(sleep(60_000, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
	});
});
