import { NextResponse } from "next/server";
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { auth } from "@/auth";
import { getProfile, memberTier } from "@/lib/profile-blob";
import { takeAiCall } from "@/lib/ai-rate-limit";

export const runtime = "nodejs";

/**
 * A ticket to talk to the CarzBot voice agent.
 *
 * The browser never sees the API key. It asks here, this route asks
 * ElevenLabs for a signed URL, and the websocket the client opens carries
 * that URL instead of a credential -- which is the whole reason this route
 * exists rather than the client connecting with an agent id and a key.
 *
 * Same gates as the chat route, in the same order, because this is the same
 * feature with a different interface: a conversation costs money per minute
 * and both tiers pay for CarzBot.
 */
/**
 * Whether there is a voice agent to talk to at all.
 *
 * The composer has one microphone button and two things it could do, and
 * the client cannot see the environment to know which. This says so without
 * starting anything: no signed URL, no rate-limit slot, nothing billed. It
 * reports only that two environment variables are set, which is not a
 * secret -- and it still requires a session, because an unauthenticated
 * caller has no business asking what this deployment can do.
 */
export async function GET() {
  const session = await auth();
  if (!session?.user?.email) {
    return NextResponse.json({ configured: false }, { status: 401 });
  }
  return NextResponse.json(
    { configured: !!process.env.ELEVENLABS_API_KEY && !!process.env.ELEVENLABS_AGENT_ID },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST() {
  const key = process.env.ELEVENLABS_API_KEY;
  const agentId = process.env.ELEVENLABS_AGENT_ID;
  if (!key || !agentId) {
    return NextResponse.json({ error: "Voice isn't configured yet." }, { status: 503 });
  }

  const session = await auth();
  const email = session?.user?.email;
  if (!email) {
    return NextResponse.json({ error: "Sign in to talk to CarzBot." }, { status: 401 });
  }
  if (!memberTier(await getProfile(email))) {
    return NextResponse.json({ error: "CarzBot is a Carz PRO feature." }, { status: 402 });
  }

  /**
   * The same burst limit as the chat.
   *
   * It matters more here, not less: a signed URL is a minute of billed
   * conversation, and a loop that asks for twenty of them is twenty
   * conversations' worth of bill before anyone notices.
   */
  const gate = await takeAiCall("carzbot", email, null);
  if (!gate.ok) {
    return NextResponse.json(
      { error: "Too many attempts at once — give it a few seconds." },
      { status: 429, headers: { "Retry-After": String(gate.retryAfter) } },
    );
  }

  try {
    const client = new ElevenLabsClient({ apiKey: key });
    const { signedUrl } = await client.conversationalAi.conversations.getSignedUrl({ agentId });
    return NextResponse.json({ signedUrl }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error("carzbot voice failed:", e);
    return NextResponse.json({ error: "Couldn't start the conversation." }, { status: 502 });
  }
}
