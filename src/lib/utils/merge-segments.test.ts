import { describe, it, expect } from 'vitest';
import { mergeTranscriptParts } from './merge-segments';

describe('mergeTranscriptParts', () => {
	it('geeft sprekers uit latere delen een eigen nummer', () => {
		const { text, words } = mergeTranscriptParts([
			{ text: 'Spreker A: hallo\nSpreker B: hoi', words: [] },
			{
				text: 'Spreker A: verder',
				words: [{ text: 'verder', confidence: 0.9, speaker: 'A' }]
			}
		]);
		expect(text).toBe('Spreker A: hallo\nSpreker B: hoi\nSpreker A2: verder');
		expect(words[0].speaker).toBe('A2');
	});

	it('laat de labels ongemoeid als er maar één spreker is', () => {
		const { text } = mergeTranscriptParts([
			{ text: 'Spreker A: een' },
			{ text: 'Spreker A: twee' }
		]);
		expect(text).toBe('Spreker A: een\nSpreker A: twee');
	});

	it('verandert geen sprekertekst midden in een zin en slaat lege delen over', () => {
		const { text } = mergeTranscriptParts([
			{ text: 'Spreker A: x\nSpreker B: y' },
			{ text: '' },
			{ text: 'Spreker B: ik zei Spreker A: nee' }
		]);
		expect(text).toBe('Spreker A: x\nSpreker B: y\nSpreker B3: ik zei Spreker A: nee');
	});
});
