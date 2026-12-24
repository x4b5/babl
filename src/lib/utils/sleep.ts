/** Wacht `ms` milliseconden; stopt meteen met een AbortError als `signal` afgebroken wordt. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const abort = () => {
			clearTimeout(timer);
			reject(new DOMException('Geannuleerd', 'AbortError'));
		};
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', abort);
			resolve();
		}, ms);
		if (signal.aborted) abort();
		else signal.addEventListener('abort', abort, { once: true });
	});
}
