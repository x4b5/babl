import { createHash, timingSafeEqual } from 'node:crypto';

/** Constant-time wachtwoordvergelijking (geen lengte-lek dankzij sha256). */
export function passwordMatches(input: string, password: string): boolean {
	const a = createHash('sha256').update(input).digest();
	const b = createHash('sha256').update(password).digest();
	return timingSafeEqual(a, b);
}
