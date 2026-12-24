import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
	splitConfirmed,
	startLiveTranscription,
	stopLiveTranscription,
	pauseLiveTranscription,
	resumeLiveTranscription
} from './live-transcription';
import { PcmBuffer, startPcmCapture } from './pcm-capture';
import { getTranscribeState } from '$lib/stores/transcribe.svelte';

vi.mock('./pcm-capture', async (original) => ({
	...(await original<typeof import('./pcm-capture')>()),
	startPcmCapture: vi.fn()
}));

const RATE = 100;
const seg = (text: string, end: number) => ({ text, end });

describe('PcmBuffer', () => {
	it('voegt samples samen en gooit alleen het bevestigde begin weg', () => {
		const buffer = new PcmBuffer(2);
		buffer.push(new Float32Array([1, 2, 3]));
		buffer.push(new Float32Array([4, 5]));
		buffer.discard(2); // 2 s × 2 samples/s = 4 samples
		expect([...buffer.read()]).toEqual([5]);
		expect(buffer.seconds).toBe(0.5);
	});

	it('begrenst de buffer als de transcriptie achterloopt', () => {
		const buffer = new PcmBuffer(1);
		for (let i = 0; i < 100; i++) buffer.push(new Float32Array([i]));
		expect(buffer.seconds).toBe(60);
		expect(buffer.read()[0]).toBe(40);
	});
});

describe('splitConfirmed', () => {
	it('houdt het laatste segment voorlopig', () => {
		expect(splitConfirmed([seg('een', 2), seg('twee', 4)], 5)).toEqual({
			confirmed: 'een',
			tentative: 'twee',
			consumedSeconds: 2
		});
	});

	it('bevestigt nog niets bij één segment in een kort venster', () => {
		expect(splitConfirmed([seg('een', 5)], 5).consumedSeconds).toBe(0);
	});

	it('bevestigt een lang venster in zijn geheel, ook bij stilte', () => {
		expect(splitConfirmed([seg('lang', 20)], 21)).toEqual({
			confirmed: 'lang',
			tentative: '',
			consumedSeconds: 21
		});
		expect(splitConfirmed([], 21).consumedSeconds).toBe(21);
	});
});

describe('live transcriptie', () => {
	const s = getTranscribeState();
	const callbacks = { setLiveChunkController: vi.fn() };
	let buffer: PcmBuffer;
	let capture: { pause: () => void; resume: () => void; stop: () => void };
	let fetchMock: ReturnType<typeof vi.fn>;

	beforeEach(() => {
		vi.useFakeTimers();
		buffer = new PcmBuffer(RATE);
		capture = { pause: vi.fn(), resume: vi.fn(), stop: vi.fn() };
		vi.mocked(startPcmCapture).mockResolvedValue({ buffer, ...capture });
		fetchMock = vi.fn();
		vi.stubGlobal('fetch', fetchMock);
	});

	afterEach(() => {
		stopLiveTranscription();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	const reply = (segments: unknown[]) => ({ ok: true, json: async () => ({ segments }) });
	const speak = (seconds: number) => buffer.push(new Float32Array(seconds * RATE));

	it('blijft tekst aanvullen zonder woorden te verdubbelen', async () => {
		fetchMock
			.mockResolvedValueOnce(reply([seg('goeie', 3), seg('mor', 5)]))
			.mockResolvedValueOnce(reply([seg('morgen', 3), seg('samen', 7)]));
		startLiveTranscription({} as MediaStream, callbacks);

		await vi.advanceTimersByTimeAsync(0);
		speak(5);
		await vi.advanceTimersByTimeAsync(5000);
		expect(s.partialText).toBe('goeie mor');
		expect(buffer.seconds).toBe(2); // alleen de onbevestigde staart blijft over

		speak(5);
		await vi.advanceTimersByTimeAsync(5000);
		expect(s.partialText).toBe('goeie morgen samen');
	});

	it('haalt een mislukte ronde later in', async () => {
		fetchMock
			.mockRejectedValueOnce(new Error('weg'))
			.mockResolvedValueOnce(reply([seg('alles', 9), seg('er', 10)]));
		startLiveTranscription({} as MediaStream, callbacks);
		await vi.advanceTimersByTimeAsync(0);
		speak(5);
		await vi.advanceTimersByTimeAsync(5000);
		expect(buffer.seconds).toBe(5);
		speak(5);
		await vi.advanceTimersByTimeAsync(5000);
		expect(s.partialText).toBe('alles er');
	});

	it('stuurt niets tijdens een pauze of na het stoppen', async () => {
		startLiveTranscription({} as MediaStream, callbacks);
		await vi.advanceTimersByTimeAsync(0);
		speak(5);
		pauseLiveTranscription();
		await vi.advanceTimersByTimeAsync(10000);
		expect(capture.pause).toHaveBeenCalled();
		expect(fetchMock).not.toHaveBeenCalled();

		resumeLiveTranscription();
		stopLiveTranscription();
		await vi.advanceTimersByTimeAsync(10000);
		expect(fetchMock).not.toHaveBeenCalled();
		expect(capture.stop).toHaveBeenCalled();
	});
});
