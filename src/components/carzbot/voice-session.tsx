"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useConversation } from "@elevenlabs/react";

/**
 * A live conversation with the CarzBot agent.
 *
 * Not dictation. Dictation turns speech into text in the box and leaves the
 * asking to you; this opens a call: it listens, answers out loud, and you
 * interrupt it the way you would a person. The agent lives on ElevenLabs
 * and carries its own instructions -- the same subject scope as the typed
 * CarzBot, written for speech rather than for reading.
 *
 * The key never reaches the browser. /api/carzbot/voice checks the session
 * and the membership, asks ElevenLabs for a signed URL and returns that;
 * the websocket opens against the URL, so what the client holds is a ticket
 * to one conversation rather than a credential.
 *
 * Everything said on both sides is handed back to the thread, so the
 * conversation leaves the same transcript a typed one would.
 */
export function useVoiceSession({
  onUserSaid,
  onAgentSaid,
  onError,
}: {
  onUserSaid: (text: string) => void;
  onAgentSaid: (text: string) => void;
  onError: (message: string) => void;
}) {
  const [starting, setStarting] = useState(false);
  const sinks = useRef({ onUserSaid, onAgentSaid, onError });
  useEffect(() => {
    sinks.current = { onUserSaid, onAgentSaid, onError };
  }, [onUserSaid, onAgentSaid, onError]);

  const conversation = useConversation({
    onMessage: ({ message, source }: { message: string; source: string }) => {
      if (!message) return;
      if (source === "user") sinks.current.onUserSaid(message);
      else sinks.current.onAgentSaid(message);
    },
    onError: () => sinks.current.onError("The conversation dropped. Try again."),
  });

  const start = useCallback(async () => {
    if (starting || conversation.status === "connected") return;
    setStarting(true);
    try {
      /**
       * The microphone first, deliberately.
       *
       * Asking for the signed URL before permission means a refused prompt
       * has already spent a conversation's worth of setup, and on iOS the
       * permission sheet has to be opened by the tap itself -- not after a
       * network round trip, by which point the gesture has expired.
       */
      await navigator.mediaDevices.getUserMedia({ audio: true });

      const res = await fetch("/api/carzbot/voice", { method: "POST" });
      const data = (await res.json().catch(() => null)) as
        | { signedUrl?: string; error?: string }
        | null;
      if (!res.ok || !data?.signedUrl) {
        sinks.current.onError(data?.error || "Couldn't start the conversation.");
        return;
      }
      /**
       * Websocket, which is what a signed URL is for.
       *
       * The SDK's other transport is WebRTC, and that one takes a
       * conversation *token* rather than a URL -- the types say so, and
       * passing "webrtc" here is a compile error rather than a runtime
       * surprise. A signed URL means websocket.
       */
      await conversation.startSession({ signedUrl: data.signedUrl, connectionType: "websocket" });
    } catch (e) {
      sinks.current.onError(
        e instanceof DOMException && e.name === "NotAllowedError"
          ? "Microphone access is off for this site."
          : "Couldn't start the conversation.",
      );
    } finally {
      setStarting(false);
    }
  }, [conversation, starting]);

  const stop = useCallback(() => {
    void conversation.endSession();
  }, [conversation]);

  return {
    start,
    stop,
    /** Connected, or on the way there: the button is "stop" for both. */
    live: starting || conversation.status === "connected",
    /** True while the agent itself is talking. */
    speaking: conversation.isSpeaking,
    /**
     * Whichever side has the floor, as a 0-1 level for the orb.
     *
     * The SDK meters both ends -- getOutputVolume while the agent talks,
     * getInputVolume while you do -- so the orb swells for the voice that
     * is actually speaking rather than animating on a timer. Read inside
     * an animation frame by the caller, never into React state: sixty
     * renders a second for a number only a canvas reads is the thing that
     * makes a page like this stutter.
     */
    level: useCallback(() => {
      if (conversation.status !== "connected") return 0;
      try {
        const out = conversation.getOutputVolume();
        const input = conversation.getInputVolume();
        return Math.max(0, Math.min(1, Math.max(out, input) * 2.2));
      } catch {
        return 0;
      }
    }, [conversation]),
  };
}
