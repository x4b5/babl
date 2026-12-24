/**
 * Splitst lange transcripties voor de polijstroute — gescheiden van het endpoint zodat
 * het testbaar is.
 */

/**
 * Splitst tekst in blokken van maximaal `maxWords` woorden op zins- en regelgrenzen.
 * Regeleinden blijven staan (daar beginnen sprekers) en blokken overlappen niet:
 * elke zin wordt precies één keer verwerkt.
 */
export function splitIntoChunks(text: string, maxWords: number): string[] {
	const sentences = text.trim().split(/(?<=[.!?…]\s+|\n)(?=\S)/);
	const chunks: string[] = [];
	let current = '';
	let currentWords = 0;

	for (const sentence of sentences) {
		const words = countWords(sentence);
		if (current && currentWords + words > maxWords) {
			chunks.push(current.trim());
			current = '';
			currentWords = 0;
		}
		current += sentence;
		currentWords += words;
	}
	if (current.trim()) chunks.push(current.trim());
	return chunks;
}

export function countWords(text: string): number {
	return text.split(/\s+/).filter(Boolean).length;
}

/** De laatste `maxWords` woorden van een tekst, als aanloop voor het volgende blok. */
export function lastWords(text: string, maxWords: number): string {
	return text.split(/\s+/).filter(Boolean).slice(-maxWords).join(' ');
}
