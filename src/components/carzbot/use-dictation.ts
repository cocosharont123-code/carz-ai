"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Talking to CarzBot instead of typing at it.
 *
 * The Web Speech API, which Safari has had since iOS 14.5 behind the
 * webkit prefix and Chrome since forever. No dependency, no audio upload,
 * no API cost: the recognition runs in the browser and hands back text.
 *
 * It sends when you stop talking. A second of silence ends the question --
 * and only a second of *real* silence: every interim result pushes the
 * clock back, so the pauses inside a sentence ("what's a... Zonda worth")
 * never split it in two. One utterance is one message however many times
 * you hesitate in the middle of it.
 *
 * Interim results are written as they arrive, which is what makes it feel
 * like dictation rather than a wait: the sentence assembles and corrects
 * itself in the box while you speak.
 *
 * `supported` is false when the API is missing, and the button that uses
 * this is not rendered at all in that case -- a microphone that does
 * nothing when tapped is worse than no microphone.
 */

type SpeechResultEvent = {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }>;
};
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: SpeechResultEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
};
type RecognitionCtor = new () => Recognition;

function ctor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * How long a gap has to be before it counts as the end of a question.
 *
 * A second. Shorter and ordinary hesitation sends half a sentence; longer
 * and you are left waiting, wondering whether it heard you.
 */
const SILENCE_MS = 1000;

export function useDictation(
  onText: (text: string) => void,
  /** Called with the finished question once the speaker has stopped. */
  onSettled?: (text: string) => void,
) {
  /**
   * Whether this browser can listen.
   *
   * useSyncExternalStore because the answer differs between the server and
   * the client and React has to be told so: a lazy useState initialiser
   * would render a microphone on the client that the server never emitted,
   * which is a hydration mismatch, and an effect would be a second render
   * for something knowable on the first. The subscribe function is a no-op
   * -- no browser grows a speech API mid-session.
   */
  const supported = useSyncExternalStore(
    () => () => {},
    () => !!ctor(),
    () => false,
  );
  const [listening, setListening] = useState(false);
  const [error, setError] = useState("");
  const engine = useRef<Recognition | null>(null);
  const silence = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The newest transcript, for the timer to read when it fires. */
  const latest = useRef("");
  const settle = useRef(onSettled);
  /** What was in the box before speaking, so dictation appends rather than replaces. */
  const base = useRef("");
  const sink = useRef(onText);

  // In an effect, not during render: writing a ref while rendering is the
  // thing that makes a component miss an update, and the recogniser only
  // reads this from its own callbacks anyway.
  useEffect(() => {
    sink.current = onText;
    settle.current = onSettled;
  }, [onText, onSettled]);

  useEffect(() => () => engine.current?.abort(), []);

  const stop = useCallback(() => {
    if (silence.current) clearTimeout(silence.current);
    silence.current = null;
    engine.current?.stop();
    setListening(false);
  }, []);

  const start = useCallback((existing: string) => {
    const Ctor = ctor();
    if (!Ctor) return;
    setError("");
    base.current = existing ? `${existing.trim()} ` : "";

    const rec = new Ctor();
    rec.lang = navigator.language || "en-US";
    // Keep going through the pauses in a spoken sentence; the user decides
    // when it ends by tapping the button again.
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (e) => {
      let text = "";
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      const full = base.current + text;
      latest.current = full;
      sink.current(full);

      /**
       * Every result pushes the clock back.
       *
       * Which is what keeps one question in one message: the recogniser
       * emits interim results continuously while you speak, so the timer
       * can only reach a second during actual silence. Hesitate mid
       * sentence and it simply restarts.
       */
      if (silence.current) clearTimeout(silence.current);
      silence.current = setTimeout(() => {
        silence.current = null;
        const question = latest.current.trim();
        if (!question) return;
        // Stop first: the question has been asked, and a recogniser still
        // running would put the answer's own words into the next one.
        engine.current?.stop();
        setListening(false);
        settle.current?.(question);
      }, SILENCE_MS);
    };
    rec.onerror = (e) => {
      // "no-speech" and "aborted" are ordinary endings, not failures.
      if (e.error && e.error !== "no-speech" && e.error !== "aborted") {
        setError(
          e.error === "not-allowed"
            ? "Microphone access is off for this site."
            : "Couldn't hear that — try again.",
        );
      }
      setListening(false);
    };
    rec.onend = () => {
      if (silence.current) clearTimeout(silence.current);
      silence.current = null;
      setListening(false);
    };

    engine.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  }, []);

  return { supported, listening, error, start, stop };
}
