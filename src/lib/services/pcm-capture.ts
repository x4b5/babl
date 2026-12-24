/**
 * PCM-opname — vangt ruwe audiosamples van de microfoon op voor live transcriptie.
 *
 * MediaRecorder levert WebM-brokken waarvan alleen het eerste de bestandskop bevat;
 * losse latere brokken zijn daardoor niet te decoderen. Ruwe samples kennen dat
 * probleem niet: elk stuk is los te versturen als geldig WAV-bestand.
 */

/** Vangnet als de transcriptie structureel achterloopt: bewaar hooguit dit aantal seconden. */
const MAX_BUFFER_SECONDS = 60;

const WORKLET_NAME = 'babl-pcm-capture';
const WORKLET_SOURCE = `
registerProcessor('${WORKLET_NAME}', class extends AudioWorkletProcessor {
	process(inputs) {
		const channel = inputs[0]?.[0];
		if (channel) this.port.postMessage(channel.slice());
		return true;
	}
});`;

/** Buffer met nog niet bevestigde samples. */
export class PcmBuffer {
	private parts: Float32Array[] = [];
	private length = 0;

	constructor(readonly sampleRate: number) {}

	get seconds(): number {
		return this.length / this.sampleRate;
	}

	push(samples: Float32Array): void {
		this.parts.push(samples);
		this.length += samples.length;
		while (this.seconds > MAX_BUFFER_SECONDS) {
			this.length -= this.parts.shift()!.length;
		}
	}

	/** Alle samples die nu in de buffer zitten, als één blok. */
	read(): Float32Array {
		const out = new Float32Array(this.length);
		let offset = 0;
		for (const part of this.parts) {
			out.set(part, offset);
			offset += part.length;
		}
		return out;
	}

	/** Gooi de oudste `seconds` weg (die tekst is bevestigd). */
	discard(seconds: number): void {
		const drop = Math.min(this.length, Math.round(seconds * this.sampleRate));
		const rest = this.read().slice(drop);
		this.parts = rest.length > 0 ? [rest] : [];
		this.length = rest.length;
	}
}

export interface PcmCapture {
	buffer: PcmBuffer;
	pause: () => void;
	resume: () => void;
	stop: () => void;
}

/** Start het opvangen van samples uit een microfoonstream. */
export async function startPcmCapture(stream: MediaStream): Promise<PcmCapture> {
	const context = new AudioContext();
	const moduleUrl = URL.createObjectURL(
		new Blob([WORKLET_SOURCE], { type: 'application/javascript' })
	);
	try {
		await context.audioWorklet.addModule(moduleUrl);
	} catch (e) {
		await context.close();
		throw e;
	} finally {
		URL.revokeObjectURL(moduleUrl);
	}

	const buffer = new PcmBuffer(context.sampleRate);
	const source = context.createMediaStreamSource(stream);
	const node = new AudioWorkletNode(context, WORKLET_NAME, { numberOfOutputs: 0 });
	let paused = false;
	node.port.onmessage = (e: MessageEvent<Float32Array>) => {
		if (!paused) buffer.push(e.data);
	};
	source.connect(node);

	return {
		buffer,
		pause: () => (paused = true),
		resume: () => (paused = false),
		stop: () => {
			node.port.onmessage = null;
			source.disconnect();
			context.close();
		}
	};
}
