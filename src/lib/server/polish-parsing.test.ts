import { describe, it, expect } from 'vitest';
import { splitIntoChunks, lastWords } from './polish-parsing';

describe('splitIntoChunks', () => {
	it('laat een korte tekst heel', () => {
		expect(splitIntoChunks('Een korte zin. Nog een zin.', 400)).toEqual([
			'Een korte zin. Nog een zin.'
		]);
	});

	it('verwerkt elke zin precies één keer', () => {
		const sentences = Array.from({ length: 120 }, (_, i) => `Dit is zin nummer ${i} uit de test.`);
		const chunks = splitIntoChunks(sentences.join(' '), 100);
		expect(chunks.length).toBeGreaterThan(1);
		expect(chunks.join(' ')).toBe(sentences.join(' '));
	});

	it('behoudt regeleinden zodat sprekers herkenbaar blijven', () => {
		const text = 'Spreker A: hallo daar\nSpreker B: hoi';
		expect(splitIntoChunks(text, 400)).toEqual([text]);
		expect(splitIntoChunks(text, 4)).toEqual(['Spreker A: hallo daar', 'Spreker B: hoi']);
	});

	it('geeft niets terug voor lege tekst', () => {
		expect(splitIntoChunks('   ', 400)).toEqual([]);
	});
});

describe('lastWords', () => {
	it('geeft de laatste woorden', () => {
		expect(lastWords('een twee  drie vier', 2)).toBe('drie vier');
	});
});
