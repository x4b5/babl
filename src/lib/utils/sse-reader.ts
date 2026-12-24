/**
 * Shared SSE stream reader with stall detection and JSON error recovery.
 * Eliminates duplicated SSE parsing across transcription and polishing flows.
 */

export interface SSEEvent {
	type: string;
	[key: string]: unknown;
}

export interface SSEReaderOptions {
	/** AbortController to cancel the stream. */
	controller: AbortController;
	/** Timeout in ms — abort if no data received within this window. */
	stallTimeoutMs: number;
	/** Called for each parsed SSE event. Return `'stop'` to end reading early. */
	onEvent: (event: SSEEvent) => void | 'stop';
	/** Called when a malformed SSE line cannot be parsed as JSON. */
	onParseError?: (line: string, error: unknown) => void;
}

/**
 * Read an SSE stream from a fetch Response with stall detection.
 * Handles the `data: {...}\n` protocol used by the backend.
 *
 * @returns `true` when the stream ended or was stopped by `onEvent`.
 * @throws `TimeoutError` when no data arrived in time; `AbortError` when cancelled.
 */
export async function readSSEStream(
	response: Response,
	options: SSEReaderOptions
): Promise<boolean> {
	const { controller, stallTimeoutMs, onEvent, onParseError } = options;
	const reader = response.body!.getReader();
	const decoder = new TextDecoder();
	let buffer = '';

	let stalled = false;
	const onStall = () => {
		stalled = true;
		controller.abort();
	};
	let stallTimeout = setTimeout(onStall, stallTimeoutMs);
	const resetStall = () => {
		clearTimeout(stallTimeout);
		stallTimeout = setTimeout(onStall, stallTimeoutMs);
	};

	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) {
				clearTimeout(stallTimeout);
				return true;
			}
			resetStall();
			buffer += decoder.decode(value, { stream: true });
			const lines = buffer.split('\n');
			buffer = lines.pop() || '';

			for (const line of lines) {
				if (!line.startsWith('data: ')) continue;
				let event: SSEEvent;
				try {
					event = JSON.parse(line.slice(6));
				} catch (parseErr) {
					onParseError?.(line, parseErr);
					continue;
				}
				const result = onEvent(event);
				if (result === 'stop') {
					clearTimeout(stallTimeout);
					return true;
				}
			}
		}
	} catch (e) {
		// Onderscheid een vastloper (melden) van een annulering door de gebruiker (stil)
		if (stalled) throw new DOMException('SSE stream timeout', 'TimeoutError');
		throw e;
	} finally {
		clearTimeout(stallTimeout);
	}
}
