/**
 * The little bit of WAV surgery voice-output.ts needs.
 *
 * Kokoro writes 16-bit PCM at 24 kHz, one file per spoken chunk, and `afplay`
 * takes exactly one file per process — so every extra process pays the audio
 * device's start-up cost again (~1.2s on a Bluetooth output, which is how
 * sentences end up separated by a second of dead air). Playing the chunks that
 * are already synthesized as a single file removes that cost, which means
 * splicing their sample data together.
 *
 * Not an extension: pi only auto-discovers `extensions/*.ts` and
 * `extensions/<dir>/index.ts`, so this file is import-only.
 */

/** The pieces of a RIFF/WAVE file this module cares about. */
export interface ParsedWav {
	/** Raw `fmt ` payload, compared byte for byte before joining. */
	fmt: Buffer;
	/** Raw sample data. */
	data: Buffer;
	/** `1` for PCM, `3` for IEEE float, `0xFFFE` for extensible. */
	audioFormat: number;
	channels: number;
	sampleRate: number;
	bitsPerSample: number;
}

/**
 * Walk the RIFF chunks and pull out `fmt ` and `data`.
 *
 * Chunks are padded to an even length, and nothing promises `fmt ` comes first,
 * so this walks rather than assuming the canonical 44-byte layout.
 */
export function parseWav(buffer: Buffer): ParsedWav | undefined {
	if (buffer.length < 12) return undefined;
	if (buffer.toString("latin1", 0, 4) !== "RIFF") return undefined;
	if (buffer.toString("latin1", 8, 12) !== "WAVE") return undefined;

	let fmt: Buffer | undefined;
	let data: Buffer | undefined;
	let offset = 12;
	while (offset + 8 <= buffer.length) {
		const id = buffer.toString("latin1", offset, offset + 4);
		const size = buffer.readUInt32LE(offset + 4);
		const start = offset + 8;
		// A truncated file (a writer that died mid-flush) still has usable data.
		const end = Math.min(start + size, buffer.length);
		if (id === "fmt " && fmt === undefined) fmt = buffer.subarray(start, end);
		if (id === "data" && data === undefined) data = buffer.subarray(start, end);
		offset = start + size + (size % 2);
	}
	if (!fmt || !data || fmt.length < 16) return undefined;

	return {
		fmt,
		data,
		audioFormat: fmt.readUInt16LE(0),
		channels: fmt.readUInt16LE(2),
		sampleRate: fmt.readUInt32LE(4),
		bitsPerSample: fmt.readUInt16LE(14),
	};
}

/** Seconds of audio, so a caller can report what it is about to play. */
export function wavSeconds(buffer: Buffer): number {
	const parsed = parseWav(buffer);
	if (!parsed) return 0;
	const bytesPerFrame = (parsed.bitsPerSample / 8) * parsed.channels;
	if (!bytesPerFrame || !parsed.sampleRate) return 0;
	return parsed.data.length / bytesPerFrame / parsed.sampleRate;
}

/** Canonical 44-byte PCM header, so the join does not inherit a weird one. */
function pcmHeader(fmt: Buffer, dataBytes: number): Buffer {
	const header = Buffer.alloc(44);
	header.write("RIFF", 0, "latin1");
	header.writeUInt32LE(36 + dataBytes, 4);
	header.write("WAVE", 8, "latin1");
	header.write("fmt ", 12, "latin1");
	header.writeUInt32LE(16, 16);
	// format, channels, sample rate, byte rate, block align, bits: all from the
	// source, but re-emitted as the plain 16-byte PCM description.
	fmt.copy(header, 20, 0, 16);
	header.writeUInt32LE(fmt.readUInt16LE(2) * (fmt.readUInt16LE(14) / 8) * fmt.readUInt32LE(4), 28);
	header.writeUInt16LE(fmt.readUInt16LE(2) * (fmt.readUInt16LE(14) / 8), 32);
	header.write("data", 36, "latin1");
	header.writeUInt32LE(dataBytes, 40);
	return header;
}

/**
 * Splice several WAVs into one, or return undefined when they cannot be
 * concatenated safely: different formats must not be glued together, and a
 * non-PCM or truncated file is not worth guessing about. The caller falls back
 * to playing them one at a time.
 */
export function joinWavs(buffers: Buffer[]): Buffer | undefined {
	if (buffers.length === 0) return undefined;
	if (buffers.length === 1) return buffers[0];

	const parsed = buffers.map(parseWav);
	const [first] = parsed;
	if (!first) return undefined;
	if (first.audioFormat !== 1 || first.bitsPerSample === 0) return undefined;

	const total = first.data.length + parsed.slice(1).reduce((sum, p) => sum + (p?.data.length ?? 0), 0);
	const pieces: Buffer[] = [pcmHeader(first.fmt, total), first.data];
	for (const next of parsed.slice(1)) {
		if (!next) return undefined;
		// A different fmt chunk means a different voice, rate or language: playing
		// them back to back in one process would silently resample.
		if (!next.fmt.equals(first.fmt)) return undefined;
		pieces.push(next.data);
	}
	return Buffer.concat(pieces);
}

/**
 * Append silence to the end of a wav.
 *
 * `ffplay` closes the audio device the moment it reaches EOF, so whatever is still
 * in that device's buffer is dropped. Measured on a Bluetooth output, a 20.000s file
 * comes back 19.90s of audible audio: about 100ms of the last syllable, which is
 * exactly long enough to eat a trailing "s" or the decay of a vowel. Padding the
 * file makes the player run past the end of the speech before it quits.
 */
export function withTrailingSilence(wav: Buffer, ms: number): Buffer | undefined {
	const parsed = parseWav(wav);
	if (!parsed) return undefined;
	if (parsed.audioFormat !== 1 || parsed.bitsPerSample === 0) return undefined;
	if (ms <= 0) return wav;

	const bytesPerFrame = (parsed.bitsPerSample / 8) * parsed.channels;
	const padding = Math.round(((parsed.sampleRate * ms) / 1000) * bytesPerFrame);
	if (padding <= 0) return wav;

	return Buffer.concat([pcmHeader(parsed.fmt, parsed.data.length + padding), parsed.data, Buffer.alloc(padding)]);
}
