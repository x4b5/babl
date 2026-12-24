/**
 * Voegt de transcripties van een in delen geüploade opname samen.
 */

export interface SegmentWord {
	text: string;
	confidence: number;
	speaker?: string;
}

export interface TranscriptPart {
	text: string;
	words?: SegmentWord[];
}

const SPEAKER_PREFIX = /^Spreker\s+([A-Z0-9]+):/gm;

function speakersIn(text: string): Set<string> {
	return new Set([...text.matchAll(SPEAKER_PREFIX)].map((m) => m[1]));
}

/**
 * De sprekerherkenning begint bij elk deel opnieuw bij "A": spreker A uit deel 2 is dus niet
 * per se spreker A uit deel 1. Bij gesprekken krijgen latere delen daarom een eigen nummer
 * (A2, B2, …), zodat de gebruiker ze bewust kan samenvoegen in plaats van dat BABL stil gokt.
 */
export function mergeTranscriptParts(parts: TranscriptPart[]): {
	text: string;
	words: SegmentWord[];
} {
	const isConversation = parts.some((part) => speakersIn(part.text).size > 1);
	const texts: string[] = [];
	const words: SegmentWord[] = [];

	parts.forEach((part, i) => {
		const suffix = isConversation && i > 0 ? String(i + 1) : '';
		if (part.text) texts.push(part.text.replace(SPEAKER_PREFIX, `Spreker $1${suffix}:`));
		for (const word of part.words ?? []) {
			words.push(word.speaker ? { ...word, speaker: `${word.speaker}${suffix}` } : word);
		}
	});

	return { text: texts.join('\n'), words };
}
