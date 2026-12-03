import { NextResponse } from "next/server";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { auth } from "@/auth";
import { getProfile, memberTier } from "@/lib/profile-blob";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The answer, spoken.
 *
 * A question asked out loud should be answered out loud. The live agent
 * does that by itself, but it is only available where ELEVENLABS_AGENT_ID
 * is set, and dictation -- which is what the microphone falls back to --
 * produced a typed answer to a spoken question. This is the other half.
 *
 * George, the same voice as the agent, so CarzBot sounds like one thing.
 *
 * eleven_flash_v2_5 rather than the skill's eleven_v4 default: this is a
 * reply to a question someone is waiting on with the phone in their hand,
 * and 75ms to first byte against v4's standard latency is the difference
 * between an answer and a pause. The text is a few sentences of plain
 * English, which is where flash gives up the least.
 */
const VOICE_ID = "JBFqnCBsd6RMkjVDRZzb";
const MODEL_ID = "eleven_flash_v2_5";

/** Long answers are for reading. Past this, speech is a monologue. */
const MAX_CHARS = 1200;

export async function POST(req: Request) {
  const key = process.env.ELEVENLABS_API_KEY;
  if (!key) {
    return NextResponse.json({ error: "Speech isn't configured yet." }, { status: 503 });
  }

  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Sign in to use CarzBot." }, { status: 401 });
  }
  if (!memberTier(await getProfile(email))) {
    return NextResponse.json({ error: "CarzBot is a Carz PRO feature." }, { status: 402 });
  }

  let body: { text?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 });
  }

  /**
   * Spoken, not rendered.
   *
   * The answer arrives as markdown -- bold, bullets, pipe tables -- and a
   * voice reading "asterisk asterisk five hundred" is worse than no voice
   * at all. This strips the syntax and keeps the words, and turns a table
   * into its cells separated by pauses rather than by pipes.
   */
  const spoken = (body.text ?? "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s*#{1,6}\s*/gm, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, "")
    .replace(/\s*\|\s*/g, ", ")
    .replace(/\n{2,}/g, ". ")
    // A table's empty corner cell leaves ", ," to stutter over.
    .replace(/(,\s*){2,}/g, ", ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_CHARS);

  if (!spoken) {
    return NextResponse.json({ error: "Nothing to say." }, { status: 400 });
  }

  try {
    const client = new ElevenLabsClient({ apiKey: key });
    const audio = await client.textToSpeech.stream(VOICE_ID, {
      text: spoken,
      modelId: MODEL_ID,
    });

    /**
     * Streamed straight through to the browser.
     *
     * The SDK hands back a web ReadableStream and a Response takes one, so
     * nothing is buffered on this side: the first audio reaches the phone
     * while the rest is still being generated.
     */
    return new Response(audio as unknown as ReadableStream, {
      headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" },
    });
  } catch (e) {
    console.error("carzbot speak failed:", e);
    return NextResponse.json({ error: "Couldn't speak that." }, { status: 502 });
  }
}
