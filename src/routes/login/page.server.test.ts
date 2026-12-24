import { describe, it, expect, vi } from 'vitest';
import { actions } from './+page.server';

vi.mock('$env/dynamic/private', () => ({ env: { ACCESS_PASSWORD: 'geheim' } }));
vi.mock('../../hooks.server', () => ({ createToken: () => 'token' }));

function login(password: string, ip: string) {
	const body = new FormData();
	body.set('password', password);
	const cookies = { set: vi.fn() };
	const result = actions.default({
		request: new Request('http://localhost/login', { method: 'POST', body }),
		cookies,
		getClientAddress: () => ip
	} as unknown as Parameters<typeof actions.default>[0]);
	return { result: Promise.resolve(result), cookies };
}

describe('login', () => {
	it('laat het juiste wachtwoord door', async () => {
		const { result, cookies } = login('geheim', '1.1.1.1');
		await expect(result).rejects.toMatchObject({ status: 303, location: '/' });
		expect(cookies.set).toHaveBeenCalledTimes(1);
	});

	it('blokkeert na vijf pogingen, ook met het juiste wachtwoord', async () => {
		for (let i = 0; i < 5; i++) {
			expect(await login('fout', '2.2.2.2').result).toMatchObject({ status: 400 });
		}
		const { result, cookies } = login('geheim', '2.2.2.2');
		expect(await result).toMatchObject({ status: 429, data: { rateLimited: true } });
		expect(cookies.set).not.toHaveBeenCalled();
	});
});
