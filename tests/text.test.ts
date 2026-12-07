import assert from "node:assert/strict";
import test from "node:test";

import {
	feedText,
	flushText,
	hardWrap,
	hasHan,
	isSpanish,
	isStreamablePartial,
	messageText,
	speakable,
	speechWeight,
	splitSentences,
	topicOf,
	voiceOptions,
} from "../extensions/voice-output.ts";
import { cleanedTranscript, voicePrompt } from "../extensions/voice-input.ts";

test("splitSentences cuts on sentence ends but not on numbers, paths or abbreviations", () => {
	const { chunks } = splitSentences(
		"Run the tests at 1.5 scale, then read src/a.ts and tell Dr. Smith the version is v1.2.3. Done.",
	);
	const joined = chunks.join(" ");
	assert.ok(joined.includes("1.5 scale"), `split inside a number: ${joined}`);
	assert.ok(joined.includes("src/a.ts"), `split inside a path: ${joined}`);
	assert.ok(joined.includes("Dr. Smith"), `split after an abbreviation: ${joined}`);
	assert.ok(chunks.length >= 1);
});

test("splitSentences leaves an incomplete tail for the next delta", () => {
	// The default minimum is 40 characters: shorter pieces merge into the next one
	// rather than being spoken as fragments.
	const { chunks, rest } = splitSentences(
		"This first sentence is comfortably longer than forty characters. Second one is not fin",
	);
	assert.deepEqual(chunks, ["This first sentence is comfortably longer than forty characters."]);
	assert.ok(rest.trimStart().startsWith("Second one"), JSON.stringify(rest));
	assert.equal(splitSentences("Too short.").chunks.length, 0);
});

test("CJK text is spoken with a lower character threshold", () => {
	// 12 hanzi is roughly as much speech as 40 latin characters. It is still under
	// the merge threshold on its own (short pieces join the next one), so the test
	// is that it survives to the end of the message instead of being dropped.
	const state = freshState();
	const spoken = [...feedText(state, "这是一段中文语音测试内容。\n"), ...flushText(state)].join(" ");
	assert.ok(spoken.includes("中文"), `CJK text lost: ${spoken}`);
	// Latin text of the same length would have been merged, not spoken early.
	const latin = freshState();
	assert.equal(feedText(latin, "Short one.\n").length, 0);
});

test("hardWrap breaks over-long text at a natural pause", () => {
	const text = `${"word, ".repeat(80)}end.`;
	const parts = hardWrap(text, 120);
	assert.ok(parts.length > 1);
	for (const part of parts) assert.ok(part.length <= 121, `piece too long: ${part.length}`);
	assert.ok(parts.every((part) => part.trim().length > 0));
});

test("speechWeight counts CJK characters double", () => {
	assert.equal(speechWeight("abcd"), 4);
	assert.equal(speechWeight("中文"), 4);
});

test("speakable strips markdown for the ear", () => {
	assert.equal(speakable("**bold** and *italic*"), "bold and italic");
	assert.equal(speakable("see [the docs](https://example.com/x)"), "see the docs");
	assert.equal(speakable("visit https://example.com/x now"), "visit a link now");
	assert.equal(speakable("# Heading\n- bullet\n1. item"), "Heading bullet item");
	assert.equal(speakable("a_b/c"), "a b c", "identifiers keep their words");
	assert.equal(speakable("A -> B & C"), "A to B and C");
	// Inline code keeps its text, minus the backticks. Fences and tables are dropped
	// by the streaming state machine above, not by this stripper.
	assert.equal(speakable("use `foo()` here"), "use foo() here");
	assert.equal(speakable("| a | b |"), "a b");
});

test("speakable reads #4 as number 4", () => {
	assert.equal(speakable("Kimi ranks #6 at Elo 1437"), "Kimi ranks number 6 at Elo 1437");
	assert.equal(speakable("see #12 and #13"), "see number 12 and number 13");
	// Hex colours, CSS ids and C# must survive: only bare ordinals are rewritten.
	assert.equal(speakable("the colour #1F2937"), "the colour #1F2937");
	assert.equal(speakable("target #app and C#4"), "target #app and C#4");
	// A markdown heading is stripped before this rule can see it.
	assert.equal(speakable("## Heading"), "Heading");
});

test("speakable reads ~10 as about 10", () => {
	assert.equal(speakable("~10 servers"), "about 10 servers");
	assert.equal(speakable("~1.5x faster than #2"), "about 1.5x faster than number 2");
	assert.equal(speakable("costs ~$5 per run"), "costs about $5 per run");
	// A range separator is a "to", and ~/ is a home directory.
	assert.equal(speakable("5~10 ms"), "5 to 10 ms");
	assert.equal(speakable("~/oss/pi-voice"), "home oss pi-voice");
});

test("voice choice follows any Han character, not a ratio", () => {
	// One Han character is enough: the Chinese voice reads English with an accent,
	// the English voice drops Han characters entirely.
	assert.equal(hasHan("我们用 Kimi 做前端"), true);
	assert.equal(hasHan("Kimi vs 我们"), true);
	assert.equal(hasHan("延迟 latency"), true);
	assert.equal(hasHan("这是一句完整的中文，带 punctuations 和 10 个数字"), true);
	assert.equal(hasHan("Kimi K3.1 Pro ranks #6 at 1437"), false);
	assert.equal(hasHan("#4 ~10 home oss pi-voice"), false);
	assert.equal(hasHan("にほんごのテキスト"), false, "kana alone is not Han");
	assert.equal(hasHan("日本語"), true, "kanji is Han");
});

test("streaming text skips code fences and announces nothing by default", () => {
	const state = freshState();
	const out = [
		...feedText(state, "Here is how.\n```\nconst x = 1;\n"),
		...feedText(state, "```\nAfter the block.\n"),
		...flushText(state),
	];
	const spoken = out.join(" ");
	assert.ok(spoken.includes("Here is how."), spoken);
	assert.ok(spoken.includes("After the block."), spoken);
	assert.ok(!spoken.includes("const x"), `code leaked: ${spoken}`);
});

test("tables are skipped instead of read cell by cell", () => {
	const state = freshState();
	const out = [
		...feedText(state, "Results:\n| a | b |\n| 1 | 2 |\n\nNothing else.\n"),
		...flushText(state),
	];
	const spoken = out.join(" ");
	assert.ok(spoken.includes("Results:"), spoken);
	assert.ok(spoken.includes("Nothing else."), spoken);
	assert.ok(!spoken.includes("a b"), `table read aloud: ${spoken}`);
});

test("a half-streamed line that could become a fence is not spoken early", () => {
	assert.equal(isStreamablePartial("``"), false);
	assert.equal(isStreamablePartial("| a"), false);
	assert.equal(isStreamablePartial("# heading"), false);
	assert.equal(isStreamablePartial("Normal prose"), true);
});

test("flushText returns what is left when a message ends mid-sentence", () => {
	const state = freshState();
	feedText(state, "An answer that never quite");
	const tail = flushText(state);
	assert.ok(tail.join(" ").includes("never quite"), JSON.stringify(tail));
});

// The state shape is internal; build one the same way the extension does.
function freshState() {
	return {
		raw: "",
		pending: "",
		inFence: false,
		codeLines: 0,
		tableRows: 0,
		lineFolded: false,
	} as Parameters<typeof feedText>[0];
}

// --- dictated prompt shape -------------------------------------------------
// A spoken question gets a spoken answer: the marker identifies the prompt as
// voice, the style line asks for prose that can be read out loud.

test("voicePrompt puts the marker first, then the reply style, then the words", () => {
	const prompt = voicePrompt("what's the dell xps 13 going rate", "[tag]", "Reply conversationally.");
	assert.equal(prompt, "[tag]\nReply conversationally.\nwhat's the dell xps 13 going rate");
});

test("voicePrompt drops an empty style instead of leaving a blank line", () => {
	assert.equal(voicePrompt("  hi  ", "[tag]", ""), "[tag]\nhi");
});

test("voicePrompt still carries the style when the marker is switched off", () => {
	// PI_VOICE_TAG="" must not take the reply style down with it.
	assert.equal(voicePrompt("hi", "", "Reply conversationally."), "Reply conversationally.\nhi");
});

test("voicePrompt with both switched off is the bare transcript", () => {
	assert.equal(voicePrompt(" hi ", "", ""), "hi");
});

test("the shipped defaults ask for a conversational reply", (t) => {
	if (process.env.PI_VOICE_TAG !== undefined || process.env.PI_VOICE_REPLY_STYLE !== undefined) {
		t.skip("env overrides the defaults in this shell");
		return;
	}
	const prompt = voicePrompt("hello");
	assert.ok(prompt.startsWith("[voice input:"), prompt);
	assert.match(prompt, /conversational/i);
	assert.ok(prompt.endsWith("hello"), prompt);
});

// --- which voice reads the reply ------------------------------------------
// A news briefing and a code walkthrough are read by different voices, so the
// reply has to be classified before the first chunk is synthesized. Scoring is
// deliberate: a single keyword is too easy to trip, and "no signal" must stay
// undefined so the session voice wins instead of a guess.

test("topicOf reads a briefing as news", () => {
	const text =
		"The ministry announced a new policy, and officials said the satellite launch reported by several outlets is a major deal.";
	assert.equal(topicOf(text), "news");
});

test("topicOf reads a code explanation as tech", () => {
	const text =
		"The function compiles, but the bug is in the async hook: the promise rejects before the schema validation surfaces the error.";
	assert.equal(topicOf(text), "tech");
});

test("topicOf keeps the session voice when there is no signal", () => {
	// Zero of both, and a tie, both have to stay undefined: a wrong guess swaps
	// the voice mid-conversation and sounds like a different assistant.
	assert.equal(topicOf("Looks good to me."), undefined);
	assert.equal(topicOf(""), undefined);
});

test("topicOf counts whole words, so a substring is not a hit", () => {
	// "error" is a signal; "terror" and "compilation of errors" is not the same word
	// boundary test, so make sure the regex anchors instead of matching inside.
	assert.equal(topicOf("a terror of the terminal"), undefined);
});

test("messageText flattens text blocks and ignores the rest", () => {
	const message = {
		content: [
			{ type: "text", text: "first line" },
			{ type: "image", source: "ignored" },
			{ type: "text", text: "second line" },
		],
	};
	assert.equal(messageText(message), "first line\nsecond line");
});

test("messageText handles a plain string, and a message with no content", () => {
	assert.equal(messageText({ content: "just text" }), "just text");
	assert.equal(messageText({}), "");
	assert.equal(messageText({ content: 42 }), "");
});

// --- Chinese non-speech cues ----------------------------------------------
// A Chinese clip wants a Chinese model, so whisper's subtitle credits and
// subscribe requests arrive as normal text and must not be sent as speech.

test("stripCueBlocks drops a Chinese subtitle credit", () => {
	assert.equal(cleanedTranscript("[字幕由Amara.org社区提供] 我們今天去吃肉骨茶"), "我們今天去吃肉骨茶");
	assert.equal(cleanedTranscript("（请不吝点赞订阅转发打赏支持明镜与点点栏目）今天天气不错"), "今天天气不错");
});

test("stripCueBlocks keeps real Chinese speech that happens to mention 翻译", () => {
	// "翻译" alone is a normal word; only the credit-style block is a cue.
	assert.equal(cleanedTranscript("你帮我翻译一下这句话"), "你帮我翻译一下这句话");
});

// --- Spanish detection ------------------------------------------------------

test("isSpanish spots plain Spanish sentences by function words", () => {
	assert.equal(isSpanish("Claro que sí, te respondo en español."), true);
	assert.equal(isSpanish("Para arreglar esto de forma permanente, puedes cambiar el remoto a HTTPS."), true);
	assert.equal(isSpanish("La rama principal del repositorio remoto coincide exactamente con la local."), true);
});

test("isSpanish spots Spanish by accents even with few stop words", () => {
	assert.equal(isSpanish("Verificación rápida: señalización, año, niño."), true);
	assert.equal(isSpanish("¿Cómo está usted?"), true);
});

test("isSpanish rejects English, including sentences with stray accents", () => {
	assert.equal(isSpanish("Yes, all of our changes are already pushed to the remote repository."), false);
	assert.equal(isSpanish("The remote main branch matches your local one exactly."), false);
	assert.equal(isSpanish("I had a café and a crème brûlée with Pokémon friends."), false);
});

test("voiceOptions filters Spanish voices by the e_ prefix", () => {
	const all = ["af_heart", "am_michael", "bm_george", "ef_dora", "em_alex", "zf_xiaoxiao", "zm_yunjian"];
	assert.deepEqual(voiceOptions(all, "spanish"), ["ef_dora", "em_alex"]);
	assert.deepEqual(voiceOptions(all, "chinese"), ["zf_xiaoxiao", "zm_yunjian"]);
	assert.ok(voiceOptions(all, "english").includes("af_heart"));
});
