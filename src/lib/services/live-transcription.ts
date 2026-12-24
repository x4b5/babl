/**
 * Live transcription service — stuurt tijdens de opname de nog niet bevestigde audio
 * naar lokale Whisper en toont de voorlopige tekst. De definitieve transcriptie
 * gebeurt altijd na afloop over de volledige opname.
 */

import { encodeWav } from '$lib/utils/audio';
import { startPcmCapture, type PcmCapture } from './pcm-capture';
import {
	LOCAL_BACKEND_URL,
	setLanguage,
	setPartialText,
	setLiveWorking,
	getTranscribeState
} from '$lib/stores/transcribe.svelte';

const LIVE_INTERVAL_MS = 5000;
/** Vanaf deze lengte wordt een venster in zijn geheel bevestigd, ook zonder tweede segment. */
const MAX_WINDOW_SECONDS = 20;

interface LiveTranscriptionCallbacks {
	setLiveChunkController: (v: AbortController | undefined) => void;
}

export interface LiveSegment {
	text: string;
	end: number;
}

interface LiveSession {
	running: boolean;
	paused: boolean;
	capture: PcmCapture | undefined;
	confirmedText: string;
}

let session: LiveSession | undefined;

/**
 * Splitst de segmenten van een venster in bevestigde tekst en een voorlopige staart.
 * Het laatste segment kan midden in een zin zijn afgekapt, dus dat luisteren we de
 * volgende ronde opnieuw af. Zo raken er geen woorden kwijt en komt niets dubbel.
 */
export function splitConfirmed(
	segments: LiveSegment[],
	windowSeconds: number
): { confirmed: string; tentative: string; consumedSeconds: number } {
	const join = (list: LiveSegment[]) => list.map((seg) => seg.text).join(' ');
	if (windowSeconds >= MAX_WINDOW_SECONDS && segments.length < 2) {
		return { confirmed: join(segments), tentative: '', consumedSeconds: windowSeconds };
	}
	const done = segments.slice(0, -1);
	return {
		confirmed: join(done),
		tentative: join(segments.slice(-1)),
		consumedSeconds: done.length > 0 ? Math.min(done[done.length - 1].end, windowSeconds) : 0
	};
}

async function sendLiveWindow(
	current: LiveSession,
	capture: PcmCapture,
	callbacks: LiveTranscriptionCallbacks
): Promise<void> {
	const { buffer } = capture;
	const windowSeconds = buffer.seconds;
	if (windowSeconds < 1) return;

	const s = getTranscribeState();
	const controller = new AbortController();
	callbacks.setLiveChunkController(controller);
	try {
		const wav = new Blob([encodeWav(buffer.read(), buffer.sampleRate)], { type: 'audio/wav' });
		const formData = new FormData();
		formData.append('file', wav, 'live.wav');
		formData.append('lang', s.lang);
		formData.append('region', s.region);
		const resp = await fetch(`${LOCAL_BACKEND_URL}/transcribe-live`, {
			method: 'POST',
			body: formData,
			signal: controller.signal
		});
		if (!resp.ok) return;
		const data = await resp.json();
		if (!current.running) return;
		if (data.language) setLanguage(data.language);

		const { confirmed, tentative, consumedSeconds } = splitConfirmed(
			data.segments || [],
			windowSeconds
		);
		buffer.discard(consumedSeconds);
		current.confirmedText = [current.confirmedText, confirmed].filter(Boolean).join(' ');
		const text = [current.confirmedText, tentative].filter(Boolean).join(' ');
		if (text) {
			setPartialText(text);
			setLiveWorking(true);
		}
	} catch {
		// Live tekst is een extraatje: een mislukte ronde wordt de volgende keer ingehaald
	} finally {
		callbacks.setLiveChunkController(undefined);
	}
}

export async function startLiveTranscription(
	stream: MediaStream,
	callbacks: LiveTranscriptionCallbacks
): Promise<void> {
	stopLiveTranscription();
	setPartialText('');
	setLiveWorking(false);
	const current: LiveSession = {
		running: true,
		paused: false,
		capture: undefined,
		confirmedText: ''
	};
	session = current;

	let capture: PcmCapture;
	try {
		capture = await startPcmCapture(stream);
	} catch {
		return; // Browser zonder AudioWorklet: geen live tekst, de opname zelf loopt gewoon door
	}
	if (!current.running) {
		capture.stop();
		return;
	}
	current.capture = capture;
	if (current.paused) capture.pause();

	while (current.running) {
		await new Promise((r) => setTimeout(r, LIVE_INTERVAL_MS));
		if (current.running && !current.paused) await sendLiveWindow(current, capture, callbacks);
	}
}

export function pauseLiveTranscription(): void {
	if (!session) return;
	session.paused = true;
	session.capture?.pause();
}

export function resumeLiveTranscription(): void {
	if (!session) return;
	session.paused = false;
	session.capture?.resume();
}

export function stopLiveTranscription(): void {
	if (!session) return;
	session.running = false;
	session.capture?.stop();
	session = undefined;
}
