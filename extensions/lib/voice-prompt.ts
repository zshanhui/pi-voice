/**
 * The block of text voice-input.ts puts in front of a dictated transcript, kept in
 * one place because two extensions have to agree on it: voice-input.ts writes it,
 * and sticky-question.ts takes it back off again so the pinned prompt shows the
 * words that were actually spoken rather than the boilerplate around them.
 *
 * Two lines ride along with every dictated prompt:
 *   - the marker, so the model (and the `input` hook) knows the text was spoken;
 *   - the reply style, one line asking for a spoken-style answer.
 *
 * Not an extension: pi only auto-discovers `extensions/*.ts` and
 * `extensions/<dir>/index.ts`, so this file is import-only.
 */

/**
 * Reply styles that shipped before the current default. Kept so an older session
 * still shows its question instead of its boilerplate.
 */
const LEGACY_LINES = [
	"Answer for speech: plain sentences, no markdown unless I ask.",
];

const DEFAULT_VOICE_TAG = "[voice input: transcribed from speech, expect misheard words]";

/**
 * The conversational wording, back by request: it spells out *why* the answer should
 * be speakable (spoken aloud) and names the specific terminal habits to avoid
 * (tables, headings, code blocks), which the terse version did not.
 */
const DEFAULT_REPLY_STYLE =
	"Reply conversationally: this answer is spoken aloud, so write it the way you would say it — plain sentences, no markdown tables, headings or code blocks unless I ask for them.";

/**
 * Marker prepended to submitted prompts that came from the microphone, so the
 * model knows the text was transcribed rather than typed. Set PI_VOICE_TAG to an
 * empty string or "0" to submit the bare transcript.
 */
export const VOICE_TAG = (() => {
	const raw = process.env.PI_VOICE_TAG;
	if (raw === undefined) return DEFAULT_VOICE_TAG;
	const value = raw.trim();
	return value === "0" || value === "" ? "" : value;
})();

/**
 * Reply style that rides along with a dictated prompt. A spoken question should
 * get a spoken answer: voice-output.ts reads the reply out loud, and prose written
 * for a terminal (headings, tables, bullet walls, code blocks) is unspeakable. It
 * only ever reaches the model attached to a voice prompt, so typed turns keep the
 * normal technical register. Set PI_VOICE_REPLY_STYLE to your own wording, or to
 * "0"/"" to switch it off.
 */
export const REPLY_STYLE = (() => {
	const raw = process.env.PI_VOICE_REPLY_STYLE;
	if (raw === undefined) return DEFAULT_REPLY_STYLE;
	const value = raw.trim();
	return value === "0" ? "" : value;
})();

/**
 * What actually goes in front of a dictated transcript: the identifying marker
 * first (the `input` hook detects voice prompts by it), then the reply style.
 */
export const PROMPT_PREFIX = [VOICE_TAG, REPLY_STYLE].filter(Boolean).join("\n");

/**
 * Compose the message that reaches the model for a dictated transcript: the
 * marker, the reply style, then the speech. Pure, so a test can pin the shape
 * without importing a particular pair of env values.
 */
export function voicePrompt(text: string, tag = VOICE_TAG, style = REPLY_STYLE): string {
	return [[tag, style].filter(Boolean).join("\n"), text.trim()].filter(Boolean).join("\n");
}

/**
 * Undo voicePrompt() for display: drop the marker and the reply style, leave the
 * spoken words. Only a leading, exact match is removed, so a transcript that
 * happens to mention "answer for speech" survives intact. The pieces are tried
 * separately as well, because the env vars can change between the turn that was
 * sent and the render that reads it back.
 */
export function stripVoicePrefix(text: string): string {
	let rest = text.trim();
	for (let pass = 0; pass < 3; pass++) {
		const candidates = [PROMPT_PREFIX, VOICE_TAG, REPLY_STYLE, ...LEGACY_LINES].filter(Boolean);
		const match = candidates.find((prefix) => rest.startsWith(prefix));
		if (!match) break;
		rest = rest.slice(match.length).trimStart();
	}
	return rest;
}

/**
 * Mic emoji the sticky bar puts in front of a dictated question, so the pinned
 * prompt says at a glance whether it was spoken or typed.
 */
export const VOICE_EMOJI = "🎤";

/**
 * Did this prompt come from the microphone? True when the marker - or the reply
 * style that follows it - is still attached, which is how a freshly submitted
 * dictated prompt arrives. Checked before stripVoicePrefix(), which removes the
 * evidence.
 */
export function isVoicePrompt(text: string): boolean {
	const trimmed = text.trim();
	return [VOICE_TAG, REPLY_STYLE].some((line) => line !== "" && trimmed.startsWith(line));
}
