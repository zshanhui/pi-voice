import assert from "node:assert/strict";
import test from "node:test";

import { joinWavs, parseWav, wavSeconds, withTrailingSilence } from "../extensions/lib/wav.ts";

/** A canonical 44-byte-header, 16-bit mono PCM wav holding `samples` int16s. */
function pcmWav(samples: number[], { sampleRate = 24000, channels = 1 } = {}): Buffer {
	const data = Buffer.alloc(samples.length * 2);
	samples.forEach((value, index) => data.writeInt16LE(value, index * 2));
	const header = Buffer.alloc(44);
	const byteRate = sampleRate * channels * 2;
	header.write("RIFF", 0, "latin1");
	header.writeUInt32LE(36 + data.length, 4);
	header.write("WAVE", 8, "latin1");
	header.write("fmt ", 12, "latin1");
	header.writeUInt32LE(16, 16);
	header.writeUInt16LE(1, 20); // PCM
	header.writeUInt16LE(channels, 22);
	header.writeUInt32LE(sampleRate, 24);
	header.writeUInt32LE(byteRate, 28);
	header.writeUInt16LE(channels * 2, 32);
	header.writeUInt16LE(16, 34);
	header.write("data", 36, "latin1");
	header.writeUInt32LE(data.length, 40);
	return Buffer.concat([header, data]);
}

test("parseWav reads the fmt and data chunks", () => {
	const parsed = parseWav(pcmWav([1, 2, 3]));
	assert.ok(parsed);
	assert.equal(parsed.audioFormat, 1);
	assert.equal(parsed.channels, 1);
	assert.equal(parsed.sampleRate, 24000);
	assert.equal(parsed.bitsPerSample, 16);
	assert.equal(parsed.data.length, 6);
});

test("parseWav walks past chunks that are not fmt or data", () => {
	// A LIST chunk between fmt and data is normal; a fixed 44-byte assumption
	// would read it as samples.
	const wav = pcmWav([7, 8]);
	const list = Buffer.alloc(8 + 4);
	list.write("LIST", 0, "latin1");
	list.writeUInt32LE(4, 4);
	list.write("INFO", 8, "latin1");
	const withList = Buffer.concat([wav.subarray(0, 36), list, wav.subarray(36)]);
	withList.writeUInt32LE(withList.length - 8, 4);

	const parsed = parseWav(withList);
	assert.ok(parsed);
	assert.equal(parsed.data.length, 4);
	assert.equal(parsed.data.readInt16LE(0), 7);
});

test("parseWav rejects anything that is not a RIFF/WAVE file", () => {
	assert.equal(parseWav(Buffer.alloc(0)), undefined);
	assert.equal(parseWav(Buffer.from("not a wav at all, sorry")), undefined);
});

test("joinWavs concatenates samples in order behind one canonical header", () => {
	const joined = joinWavs([pcmWav([1, 2]), pcmWav([3]), pcmWav([4, 5, 6])]);
	assert.ok(joined);

	const parsed = parseWav(joined);
	assert.ok(parsed);
	assert.equal(parsed.data.length, 12, "six int16 samples");
	assert.deepEqual(
		Array.from({ length: 6 }, (_, index) => parsed.data.readInt16LE(index * 2)),
		[1, 2, 3, 4, 5, 6],
	);
	// The RIFF size field has to describe the joined file, or players truncate it.
	assert.equal(joined.readUInt32LE(4), joined.length - 8);
	assert.equal(joined.readUInt32LE(40), 12);
});

test("joinWavs refuses to glue different formats together", () => {
	// Different voice or rate means a different sample rate: playing them in one
	// process would resample one of them silently.
	assert.equal(joinWavs([pcmWav([1], { sampleRate: 24000 }), pcmWav([2], { sampleRate: 16000 })]), undefined);
	assert.equal(joinWavs([pcmWav([1], { channels: 1 }), pcmWav([2], { channels: 2 })]), undefined);
});

test("joinWavs refuses non-PCM, so float or truncated output is played the old way", () => {
	const float = pcmWav([1]);
	float.writeUInt16LE(3, 20); // IEEE float
	assert.equal(joinWavs([float, pcmWav([2])]), undefined);
	assert.equal(joinWavs([pcmWav([1]), Buffer.from("garbage")]), undefined);
});

test("joinWavs of one file is that file, unchanged", () => {
	const only = pcmWav([9, 9]);
	assert.equal(joinWavs([only]), only);
	assert.equal(joinWavs([]), undefined);
});

test("wavSeconds reports duration from the data chunk", () => {
	// 24000 samples at 24 kHz is exactly one second.
	const oneSecond = pcmWav(new Array(24000).fill(0));
	assert.equal(wavSeconds(oneSecond), 1);
	assert.equal(wavSeconds(pcmWav(new Array(48000).fill(0))), 2);
	assert.equal(wavSeconds(Buffer.from("nope")), 0);
});

test("withTrailingSilence lengthens the audio without touching the samples", () => {
	const original = pcmWav([1, 2, 3]);
	const padded = withTrailingSilence(original, 100); // 0.1s at 24kHz mono 16-bit
	assert.ok(padded);

	const parsed = parseWav(padded);
	const before = parseWav(original)!;
	assert.ok(parsed);
	assert.equal(parsed.data.length - before.data.length, 4800, "0.1s of 24kHz 16-bit mono");
	assert.deepEqual(parsed.data.subarray(0, before.data.length), before.data);
	assert.equal(padded.readUInt32LE(4), padded.length - 8, "RIFF size covers the padding");
	// 150ms is the shipped value; make sure it lands where playback needs it.
	const shipped = withTrailingSilence(original, 150);
	assert.ok(shipped);
	assert.equal(Math.round((parseWav(shipped)!.data.length - before.data.length) / 48), 150);
});

test("withTrailingSilence leaves nothing to pad alone, and refuses what it cannot rewrite", () => {
	const original = pcmWav([1, 2]);
	assert.equal(withTrailingSilence(original, 0), original);
	const float = pcmWav([1]);
	float.writeUInt16LE(3, 20);
	assert.equal(withTrailingSilence(float, 150), undefined);
	assert.equal(withTrailingSilence(Buffer.from("nope"), 150), undefined);
});
