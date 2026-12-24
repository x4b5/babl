/**
 * Transcribe store — single source of truth for all transcription state.
 * Getter-object pattern: read via getters, mutate via exported setters.
 */

import type { ErrorType } from '$lib/utils/error-types';
import { isMobile } from '$lib/utils/device';

// ── Type definitions ──────────────────────────────────────────

export type Status = 'idle' | 'preparing' | 'recording' | 'paused' | 'processing' | 'polishing';
export type Quality = 'light' | 'medium' | 'heavy';
export type Lang = 'auto' | 'nl' | 'li' | 'en';
export type Mode = 'local' | 'api';
export type ReportLength = 'samenvatting' | 'verslaglegging';
export type ApiStreamMode = 'realtime' | 'accurate';
export type Region = 'limburgs' | 'mestreechs' | 'zittesj' | 'venloos' | 'kirchroeadsj';

export interface WordWithConfidence {
	text: string;
	confidence: number;
	speaker?: string;
}

export interface AiMetadata {
	generated_by_ai: boolean;
	provider: string;
	model: string;
	prompt_version: string;
}

export interface EvalResult {
	wer: number;
	cer: number;
	substitutions: number;
	deletions: number;
	insertions: number;
	totalWords: number;
}

// ── Constants ─────────────────────────────────────────────────

// LOCAL_BACKEND_URL leeft nu in $lib/config; her-geëxporteerd zodat bestaande imports werken.
export { LOCAL_BACKEND_URL } from '$lib/config';
export const MAX_AUTO_RETRIES = 3;
export const CHUNK_INTERVAL_MS = 500; // MediaRecorder timeslice
export const SSE_STALL_TIMEOUT_MS = 30000; // 30s: abort SSE stream if no data received
export const LOCAL_SSE_STALL_TIMEOUT_MS = 120000; // 120s: local Whisper needs more time per chunk
export const RECORDING_MIN_SECONDS = 2; // minimaal 2 seconden voor betrouwbare transcriptie
export const RECORDING_MAX_SECONDS = 2 * 60 * 60; // 120 minuten max
export const RECORDING_WARN_SECONDS = 110 * 60; // waarschuwing bij 110 minuten

// AssemblyAI cost: $0.17/hour (Universal-2 $0.15 + speaker diarization $0.02)
const ASSEMBLYAI_COST_PER_SECOND = 0.17 / 3600;

// Mistral cost per 1M tokens (input/output):
// mistral-small-latest: $0.06 / $0.18
// mistral-large-latest: $2.00 / $6.00
// Estimate: ~1.3 tokens per word, output ≈ same length as input
const MISTRAL_COST_PER_WORD: Record<string, number> = {
	light: ((0.06 + 0.18) * 1.3) / 1_000_000, // ~$0.000000312/word
	medium: ((0.06 + 0.18) * 1.3) / 1_000_000, // same as light (small model)
	heavy: ((2.0 + 6.0) * 1.3) / 1_000_000 // ~$0.0000104/word (large model)
};
const REPORT_LENGTH_FACTOR: Record<string, number> = {
	samenvatting: 0.5,
	verslaglegging: 1.5
};

// ── Reactive state ────────────────────────────────────────────

let status = $state<Status>('idle');
let countdown = $state(0);
let raw = $state('');
let polished = $state('');
let language = $state('');
let error = $state('');
let errorType = $state<ErrorType | ''>('');
let countdownSeconds = $state(0);
let retryCount = $state(0);
let elapsed = $state(0);
let copiedRaw = $state(false);
let copiedPolished = $state(false);
let polishedExpanded = $state(false);
let quality = $state<Quality>('medium');
const lang: Lang = 'li';
let mode = $state<Mode>('api');
let reportLength = $state<ReportLength>('samenvatting');
let transcribeMode = $state<Mode>('api');
// Real-time staat voorlopig niet in de instellingen: losse WebM-brokken zijn niet te
// decoderen, dus er kwam vrijwel geen tekst aan. realtime-stream.ts moet eerst naar PCM.
let apiStreamMode = $state<ApiStreamMode>('accurate');
let temperature = $state(0.2);
let modelFamily = $state('qwen3');
let reconnecting = $state(false);
let reconnectStatus = $state('');
let mistralAvailable = $state(false);
let assemblyAvailable = $state(false);
let localAvailable = $state(false);
let ollamaAvailable = $state(false);
let privacyOpen = $state(false);
let keepDialect = $state(false);
let subject = $state('');
let region = $state<Region>('limburgs');
let confidenceWords = $state<WordWithConfidence[]>([]);
let lowConfidenceCount = $state(0);
let evalResult = $state<EvalResult | null>(null);
let partialText = $state('');
let liveWorking = $state(false);
let liveSegments = $state<string[]>([]);
let liveAudioDuration = $state(0);
let lastSegmentEnd = $state(0);
let apiStatus = $state('');
let processingElapsed = $state(0);
let recordingDuration = $state(0);
let waveformBars = $state<number[]>(new Array(40).fill(3));
let savedRecordingId = $state<string | null>(null);
let savedRecordingMimeType = $state('');
let speakerLabels = $state<Record<string, string>>({});
let polishAiMetadata = $state<AiMetadata | null>(null);

// ── Derived values ────────────────────────────────────────────

const formattedTime = $derived.by(() => {
	const mins = Math.floor(elapsed / 60);
	const secs = elapsed % 60;
	return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
});

const formattedProcessingTime = $derived.by(() => {
	const mins = Math.floor(processingElapsed / 60);
	const secs = processingElapsed % 60;
	return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
});

// mlx-whisper on Apple Silicon ≈ faster than real-time
const estimatedProcessingTime = $derived(Math.max(5, Math.ceil(recordingDuration * 0.5)));
const processingProgress = $derived(
	Math.min(95, Math.round((processingElapsed / estimatedProcessingTime) * 100))
);

const recordingWarning = $derived.by(() => {
	if (status !== 'recording' && status !== 'paused') return '';
	if (elapsed >= RECORDING_WARN_SECONDS) {
		const remaining = Math.max(0, RECORDING_MAX_SECONDS - elapsed);
		const mins = Math.floor(remaining / 60);
		const secs = remaining % 60;
		return `Nog ${mins}:${String(secs).padStart(2, '0')} tot maximale opnameduur`;
	}
	return '';
});

const estimatedTranscribeCost = $derived.by(() => {
	const seconds = status === 'recording' || status === 'paused' ? elapsed : recordingDuration;
	return (seconds * ASSEMBLYAI_COST_PER_SECOND).toFixed(4);
});

const estimatedPolishingCost = $derived.by(() => {
	const wordCount = raw ? raw.split(/\s+/).length : 0;
	// De API-polijstroute gebruikt altijd het grote model (mistral-large-latest),
	// dus de schatting rekent met de 'heavy'-prijs om realistisch te zijn.
	const costPerWord = MISTRAL_COST_PER_WORD['heavy'];
	const lengthFactor = REPORT_LENGTH_FACTOR[reportLength] ?? 1;
	return (wordCount * costPerWord * lengthFactor).toFixed(4);
});

// ── Getter object ─────────────────────────────────────────────

export function getTranscribeState() {
	return {
		get status() {
			return status;
		},
		get countdown() {
			return countdown;
		},
		get raw() {
			return raw;
		},
		get polished() {
			return polished;
		},
		get language() {
			return language;
		},
		get error() {
			return error;
		},
		get errorType() {
			return errorType;
		},
		get countdownSeconds() {
			return countdownSeconds;
		},
		get retryCount() {
			return retryCount;
		},
		get elapsed() {
			return elapsed;
		},
		get copiedRaw() {
			return copiedRaw;
		},
		get copiedPolished() {
			return copiedPolished;
		},
		get polishedExpanded() {
			return polishedExpanded;
		},
		get quality() {
			return quality;
		},
		get lang() {
			return lang;
		},
		get mode() {
			return mode;
		},
		get reportLength() {
			return reportLength;
		},
		get transcribeMode() {
			return transcribeMode;
		},
		get apiStreamMode() {
			return apiStreamMode;
		},
		get temperature() {
			return temperature;
		},
		get reconnecting() {
			return reconnecting;
		},
		get reconnectStatus() {
			return reconnectStatus;
		},
		get mistralAvailable() {
			return mistralAvailable;
		},
		get assemblyAvailable() {
			return assemblyAvailable;
		},
		get localAvailable() {
			return localAvailable;
		},
		get ollamaAvailable() {
			return ollamaAvailable;
		},
		get privacyOpen() {
			return privacyOpen;
		},
		get keepDialect() {
			return keepDialect;
		},
		get subject() {
			return subject;
		},
		get region() {
			return region;
		},
		get confidenceWords() {
			return confidenceWords;
		},
		get lowConfidenceCount() {
			return lowConfidenceCount;
		},
		get evalResult() {
			return evalResult;
		},
		get partialText() {
			return partialText;
		},
		get liveWorking() {
			return liveWorking;
		},
		get liveSegments() {
			return liveSegments;
		},
		get liveAudioDuration() {
			return liveAudioDuration;
		},
		get lastSegmentEnd() {
			return lastSegmentEnd;
		},
		get apiStatus() {
			return apiStatus;
		},
		get processingElapsed() {
			return processingElapsed;
		},
		get recordingDuration() {
			return recordingDuration;
		},
		get waveformBars() {
			return waveformBars;
		},
		get savedRecordingId() {
			return savedRecordingId;
		},
		get savedRecordingMimeType() {
			return savedRecordingMimeType;
		},
		get speakerLabels() {
			return speakerLabels;
		},
		get polishAiMetadata() {
			return polishAiMetadata;
		},
		// Derived
		get formattedTime() {
			return formattedTime;
		},
		get formattedProcessingTime() {
			return formattedProcessingTime;
		},
		get estimatedProcessingTime() {
			return estimatedProcessingTime;
		},
		get processingProgress() {
			return processingProgress;
		},
		get recordingWarning() {
			return recordingWarning;
		},
		get estimatedTranscribeCost() {
			return estimatedTranscribeCost;
		},
		get estimatedPolishingCost() {
			return estimatedPolishingCost;
		},
		get modelFamily() {
			return modelFamily;
		}
	};
}

// ── Setters ───────────────────────────────────────────────────

export function setStatus(v: Status) {
	status = v;
}
export function setCountdown(v: number) {
	countdown = v;
}
export function setRaw(v: string) {
	raw = v;
}
export function setPolished(v: string) {
	polished = v;
}
export function setLanguage(v: string) {
	language = v;
}
export function setError(v: string) {
	error = v;
}
export function setErrorType(v: ErrorType | '') {
	errorType = v;
}
export function setCountdownSeconds(v: number) {
	countdownSeconds = v;
}
export function setRetryCount(v: number) {
	retryCount = v;
}
export function setElapsed(v: number) {
	elapsed = v;
}
export function incrementElapsed() {
	elapsed += 1;
}
export function setPolishedExpanded(v: boolean) {
	polishedExpanded = v;
}
export function setQuality(v: Quality) {
	quality = v;
}
export function setMode(v: Mode) {
	mode = v;
}
export function setReportLength(v: ReportLength) {
	reportLength = v;
}
export function setTranscribeMode(v: Mode) {
	if (v === 'local' && isMobile()) return;
	transcribeMode = v;
}
export function setApiStreamMode(v: ApiStreamMode) {
	apiStreamMode = v;
}
export function setModelFamily(v: string) {
	modelFamily = v;
}
export function setReconnecting(v: boolean) {
	reconnecting = v;
}
export function setReconnectStatus(v: string) {
	reconnectStatus = v;
}
export function setMistralAvailable(v: boolean) {
	mistralAvailable = v;
}
export function setAssemblyAvailable(v: boolean) {
	assemblyAvailable = v;
}
export function setLocalAvailable(v: boolean) {
	localAvailable = v;
}
export function setOllamaAvailable(v: boolean) {
	ollamaAvailable = v;
}
export function setPrivacyOpen(v: boolean) {
	privacyOpen = v;
}
export function setRegion(v: Region) {
	region = v;
}
export function setSubject(v: string) {
	subject = v;
}
export function setConfidenceWords(v: WordWithConfidence[]) {
	confidenceWords = v;
}
export function setLowConfidenceCount(v: number) {
	lowConfidenceCount = v;
}
export function setEvalResult(v: EvalResult | null) {
	evalResult = v;
}
export function setPartialText(v: string) {
	partialText = v;
}
export function setLiveWorking(v: boolean) {
	liveWorking = v;
}
export function setLiveSegments(v: string[]) {
	liveSegments = v;
}
export function setLiveAudioDuration(v: number) {
	liveAudioDuration = v;
}
export function setLastSegmentEnd(v: number) {
	lastSegmentEnd = v;
}
export function setApiStatus(v: string) {
	apiStatus = v;
}
export function setProcessingElapsed(v: number) {
	processingElapsed = v;
}
export function incrementProcessingElapsed() {
	processingElapsed += 1;
}
export function setRecordingDuration(v: number) {
	recordingDuration = v;
}
export function setWaveformBars(v: number[]) {
	waveformBars = v;
}
export function appendPolished(v: string) {
	polished += v;
}
export function setSavedRecordingId(v: string | null) {
	savedRecordingId = v;
}
export function setSavedRecordingMimeType(v: string) {
	savedRecordingMimeType = v;
}
export function setSpeakerLabel(speaker: string, label: string) {
	speakerLabels = { ...speakerLabels, [speaker]: label };
}
export function setSpeakerLabels(v: Record<string, string>) {
	speakerLabels = v;
}
export function setPolishAiMetadata(v: AiMetadata | null) {
	polishAiMetadata = v;
}

/** Copy text to clipboard and flash the copied indicator. */
export async function copyText(text: string, which: 'raw' | 'polished') {
	await navigator.clipboard.writeText(text);
	if (which === 'raw') {
		copiedRaw = true;
		setTimeout(() => (copiedRaw = false), 1500);
	} else {
		copiedPolished = true;
		setTimeout(() => (copiedPolished = false), 1500);
	}
}

/** Reset polishing state for a new polishing attempt. */
export function resetForPolishing() {
	polished = '';
	polishedExpanded = false;
	polishAiMetadata = null;
	error = '';
	errorType = '';
	retryCount = 0;
	countdownSeconds = 0;
	status = 'polishing';
}

/** Terug naar rust nadat de gebruiker de lopende verwerking heeft geannuleerd. */
export function resetAfterCancel() {
	if (status === 'processing') {
		resetForTranscription();
		partialText = '';
		if (savedRecordingId) {
			error = 'Transcriptie geannuleerd. Je opname staat nog in deze browser.';
		}
	} else {
		polished = '';
	}
	status = 'idle';
}

/** Reset transcription results for a new audio send. */
export function resetForTranscription() {
	raw = '';
	polished = '';
	error = '';
	apiStatus = '';
	confidenceWords = [];
	lowConfidenceCount = 0;
	evalResult = null;
	speakerLabels = {};
}
