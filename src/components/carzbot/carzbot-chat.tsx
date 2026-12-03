"use client";

import { memo, useCallback, useEffect, useRef, useState } from "react";
import { ArrowUp, Mic, Square } from "lucide-react";
import { cn } from "@/lib/utils";
import { Markdown } from "@/components/carzbot/markdown";
import {
  useReducedMotion,
  useStickToBottom,
  useTypedStream,
} from "@/components/carzbot/chat-motion";
import { useKeyboardInset } from "@/components/carzbot/use-keyboard-inset";
import { useDictation } from "@/components/carzbot/use-dictation";
import { CarzBotMark } from "@/components/carzbot/carzbot-mark";
import { Component as AiLoader } from "@/components/ui/ai-loader";
import { ConversationProvider } from "@elevenlabs/react";
import { useVoiceSession } from "@/components/carzbot/voice-session";
import { VoiceOrbLive } from "@/components/carzbot/voice-orb-live";

/**
 * CarzBot, as a chat.
 *
 * It was the morph orb: one question, one answer, a ball that flew up the
 * screen and unfolded into a card, and nowhere to put a second question. The
 * route has always taken a transcript -- it sends the last twelve turns -- so
 * the orb was throwing away the one thing the model needed to answer a
 * follow-up. This is a thread.
 *
 * The shape is the composer that came with the request: a rounded box with the
 * field inside it and the send button in its own row underneath. Built on this
 * app's own glass and tokens rather than the `bg-neutral-900` the reference
 * hardcodes, and without the attach button -- CarzBot takes text, photographs
 * go to Spot, and a paperclip that opens nothing is worse than no paperclip.
 *
 * The four starter chips are gone by request. The empty screen is the
 * heading, the line under it and the box: nothing to tap but the thing you
 * were going to tap anyway.
 */

type Turn = { role: "user" | "assistant"; content: string };

/**
 * The finished turns.
 *
 * Its own component, memoised on the array, so the thread does not re-render
 * on every character of the answer being typed out below it -- which at 60fps
 * for the length of an answer is the difference between a chat and a slide
 * show. The array identity only changes when a turn is added, which is
 * exactly when this should redraw.
 */
const Thread = memo(function Thread({ turns }: { turns: Turn[] }) {
  return (
    <>
      {turns.map((t, i) =>
        t.role === "user" ? (
          <p
            key={i}
            className="msg-in ml-auto max-w-[85%] rounded-card bg-carz px-4 py-2.5 text-[15px] leading-relaxed text-carz-ink"
          >
            {t.content}
          </p>
        ) : (
          /* No bubble on the assistant's side. Both of the other two set
             the answer as plain text on the page and keep the pill for the
             person asking, which is what makes a long answer readable --
             a glass card around four paragraphs is a box you read inside a
             box. */
          <div key={i} className="msg-in max-w-full space-y-3">
            <Markdown text={t.content} />
          </div>
        ),
      )}
    </>
  );
});

/**
 * Three dots, where the answer will be.
 *
 * Inside the assistant's own bubble rather than a line of text above it, so
 * when the first words arrive the dots fade out and the answer fades in
 * inside the same box -- no second bubble appearing, nothing jumping. The
 * wave is opacity and scale on a 1.2s loop, staggered by 160ms, which is the
 * stagger that reads as one wave rather than three separate blinks.
 */
function ThinkingDots() {
  return (
    <span className="flex h-[22px] items-center gap-1.5" role="status" aria-label="CarzBot is thinking">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="carz-dot h-[7px] w-[7px] rounded-full bg-[var(--color-secondary-text)]"
          style={{ animationDelay: `${i * 160}ms` }}
        />
      ))}
    </span>
  );
}

/**
 * Grow with the text, up to a point.
 *
 * Measured by shrinking to the minimum first: scrollHeight is the content's
 * height *or* the box's, whichever is larger, so a field that has already
 * grown never reports a smaller number and can only ratchet upwards.
 */
function useAutoResize(min: number, max: number) {
  const ref = useRef<HTMLTextAreaElement>(null);

  const resize = useCallback(
    (reset?: boolean) => {
      const el = ref.current;
      if (!el) return;
      el.style.height = `${min}px`;
      if (reset) return;
      el.style.height = `${Math.max(min, Math.min(el.scrollHeight, max))}px`;
    },
    [min, max],
  );

  return { ref, resize };
}

/**
 * The provider the voice hooks need.
 *
 * @elevenlabs/react keeps its conversation in context, and useConversation
 * throws without it -- "useRegisterCallbacks must be used within a
 * ConversationProvider", which turned up as a prerender failure rather
 * than a type error. It wraps the whole screen rather than the composer
 * because the transcript from a call lands in the thread above it.
 */
export function CarzBotChat() {
  return (
    <ConversationProvider>
      <Chat />
    </ConversationProvider>
  );
}

function Chat() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { ref: fieldRef, resize } = useAutoResize(52, 160);
  const endRef = useRef<HTMLDivElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);

  /**
   * Keep the newest message clear of the lifted composer.
   *
   * The only part of this the CSS variable cannot do. Adding room under the
   * thread does not move what is already on screen, so a message sitting
   * where the composer has just risen to would be behind it -- this scrolls
   * the thread by exactly the overlap and no more. Not "scroll to the
   * bottom": that was the old behaviour and it threw the conversation
   * around every time the keyboard appeared.
   */
  const onKeyboard = useCallback((kb: number) => {
    const list = threadRef.current;
    const scroller = list?.closest("main");
    if (!list || !(scroller instanceof HTMLElement) || !kb) return;
    requestAnimationFrame(() => {
      const last = list.lastElementChild?.previousElementSibling;
      if (!(last instanceof HTMLElement)) return;
      const hidden = last.getBoundingClientRect().bottom - (window.innerHeight - kb);
      if (hidden > 0) scroller.scrollTop += hidden + 12;
    });
  }, []);

  const { shell: shellRef, onHeadingTap, debug, debugVisible } = useKeyboardInset(onKeyboard);
  /**
   * Dictation sends itself.
   *
   * A second of silence ends the question and it goes. Pauses inside a
   * sentence never split it: every interim result from the recogniser
   * pushes that clock back, so the timer can only run out during real
   * silence, and one utterance stays one message however much you hesitate
   * in the middle of it.
   *
   * `send` reads `value` through the ref it already keeps, so this does not
   * need to be rebuilt on every keystroke.
   */
  /**
   * Whether the question in flight was spoken.
   *
   * A spoken question gets a spoken answer; a typed one does not, because
   * nobody types a question and expects the room to start talking. The flag
   * is set by dictation's auto-send and read when the answer lands.
   */
  const askedAloud = useRef(false);

  /**
   * The answer, read out.
   *
   * One <audio> element reused rather than one per answer: a new element
   * per reply leaks them, and on iOS the first play has to happen inside
   * the gesture that started it -- the element is created on the tap that
   * starts dictation, which is that gesture, and the same element can play
   * again later without one.
   */
  const player = useRef<HTMLAudioElement | null>(null);
  const speak = useCallback(async (text: string) => {
    try {
      const res = await fetch("/api/carzbot/speak", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) return;
      const blob = await res.blob();
      const el = player.current ?? new Audio();
      player.current = el;
      el.src = URL.createObjectURL(blob);
      await el.play().catch(() => {});
    } catch {
      /* no voice this time; the answer is on screen either way */
    }
  }, []);

  const dictation = useDictation(
    setValue,
    useCallback((question: string) => {
      askedAloud.current = true;
      void sendRef.current?.(question);
    }, []),
  );

  /**
   * The live conversation, and why it takes the microphone button.
   *
   * Dictation and a voice agent are two answers to "let me talk to it", and
   * two microphones on one composer is a choice nobody wants to make. The
   * agent is the better answer when it is available -- it replies out loud
   * and can be interrupted -- so it gets the button, and dictation is what
   * the button does when the agent is not configured. Neither needs a
   * setting: the server knows which it can offer.
   *
   * What is said on both sides lands in the thread, so a spoken
   * conversation leaves the same transcript as a typed one and the two can
   * be mixed in a single thread.
   */
  const voice = useVoiceSession({
    onUserSaid: useCallback((text: string) => {
      setTurns((prev) => [...prev, { role: "user", content: text }]);
    }, []),
    onAgentSaid: useCallback((text: string) => {
      setTurns((prev) => [...prev, { role: "assistant", content: text }]);
    }, []),
    onError: useCallback((message: string) => setError(message), []),
  });
  /**
   * False until the server says otherwise, so the button never offers a
   * conversation this deployment cannot hold. Until the answer lands it is
   * dictation, which needs nothing from the server.
   */
  const [voiceOffered, setVoiceOffered] = useState(false);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/carzbot/voice", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { configured: false }))
      .then((d) => {
        if (!cancelled) setVoiceOffered(!!d?.configured);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  const reduced = useReducedMotion();
  /** The answer being typed out; "" while the dots are up. */
  const stream = useTypedStream(reduced);
  const { follow, snapBack } = useStickToBottom(threadRef);

  /**
   * The field fits whatever is in it, however it got there.
   *
   * Keyed on the value rather than called from onChange, because typing is not
   * the only thing that fills this box: a failed send puts the question back,
   * and that text arrived at a field still sized for an empty one -- two lines
   * of it were clipped behind the bottom edge. One effect covers typing, the
   * rollback and a cleared field alike.
   */
  useEffect(() => {
    resize(!value);
  }, [value, resize]);

  /**
   * Follow the conversation down.
   *
   * Two cases with different needs. A new bubble is a jump, so it gets a
   * smooth scroll; a streaming answer grows a few pixels per frame, so it
   * gets scrollTop set directly -- a smooth scroll restarted every frame
   * never finishes and the view crawls behind the words. Both stop if the
   * reader has scrolled up.
   */
  useEffect(() => {
    follow(!reduced);
    // follow reads refs only; re-running it on every turn is the point.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turns, busy]);

  useEffect(() => {
    if (stream.text) follow(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream.text]);

  async function send(text: string) {
    const question = text.trim();
    if (!question || busy) return;

    const history = turns;
    const next: Turn[] = [...history, { role: "user", content: question }];
    setTurns(next);
    setValue("");
    setError("");
    setBusy(true);
    snapBack();
    stream.reset();

    try {
      const res = await fetch("/api/carzbot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: next }),
      });

      /**
       * Every refusal arrives as JSON with a status, because every one of
       * them -- not configured, not signed in, not a member, too fast --
       * happens before the model is called and therefore before a single
       * token exists. Once the body is streaming it is plain text and there
       * is no status left to send.
       */
      if (!res.ok || !res.body) {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        /**
         * Put the thread back as it was.
         *
         * Each of those refusals is a reason the question was never asked, so
         * leaving it on screen above an error reads as a question that was
         * answered badly. Rolling back restores the starters and puts the
         * text back in the box to send again.
         */
        setTurns(history);
        setValue(question);
        setError(data?.error || "CarzBot couldn't answer that one.");
        return;
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        // stream: true, so a multi-byte character split across two chunks is
        // held until its second half arrives rather than drawn as a lozenge.
        stream.push(decoder.decode(chunk, { stream: true }));
      }
      const full = (await stream.finish()).trim();

      if (!full) {
        setTurns(history);
        setValue(question);
        setError("CarzBot couldn't answer that one.");
        return;
      }

      /**
       * The typed-out text and the committed turn swap in the same commit.
       *
       * They are identical strings by this point, so the bubble does not
       * change -- but they are rendered by different components, and doing it
       * in two steps would unmount one and mount the other with a frame of
       * nothing in between.
       */
      setTurns([...next, { role: "assistant", content: full }]);
      stream.reset();
      if (askedAloud.current) {
        askedAloud.current = false;
        void speak(full);
      }
    } catch {
      setTurns(history);
      setValue(question);
      setError("No connection to CarzBot. Check your network and try again.");
      stream.reset();
    } finally {
      setBusy(false);
    }
  }

  /**
   * The sender, held in a ref.
   *
   * Dictation's completion callback has to reach `send`, which is declared
   * further down and closes over this render's state. A ref is what lets a
   * callback created once call the newest one.
   */
  const sendRef = useRef<((text: string) => Promise<void>) | null>(null);
  sendRef.current = send;

  const empty = turns.length === 0;

  return (
    // The page's <main> is the scroller (§4). The composer sticks to its
    // bottom rather than the thread getting a scroller of its own.
    <div ref={shellRef} className="carzbot-screen flex min-h-full flex-col px-5 pb-4">
      {/* The header the other two assistants use: a small round mark and the
          agent's name, centred, held at the top while the thread scrolls
          under it. Centred rather than left-aligned because the app's back
          button already floats in the top-left corner.
      
          The mark blinks, and while an answer is on its way its eyes
          glance about -- so the header itself says the thing is working,
          with no second indicator to put anywhere. */}
      <header className="sticky top-0 z-10 -mx-5 flex items-center justify-center gap-2 bg-background/85 px-5 py-2.5 backdrop-blur-xl">
        <CarzBotMark size={28} thinking={busy} />
        <span className="text-[17px] font-semibold text-foreground">CarzBot</span>
      </header>

      {empty ? (
        /* The empty screen the other two use: the mark, large and centred,
           one line under it, and the box. Nothing else to tap. */
        <div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
          <CarzBotMark size={64} />
          {/* Triple-tap toggles the viewport readout. Temporary, and the
              only way to see these numbers on a device with no inspector. */}
          <h1 onClick={onHeadingTap} className="mt-4 text-[24px] font-semibold leading-tight text-foreground">
            What can I tell you?
          </h1>
          <p className="mt-2 max-w-[18rem] text-[15px] leading-relaxed text-[var(--color-secondary-text)]">
            Specs, values, what to look for, how to tell two cars apart.
          </p>
        </div>
      ) : (
        <div ref={threadRef} className="flex-1 space-y-4 py-4">
          <Thread turns={turns} />

          {/* The assistant's bubble, up from the moment the question is sent.
          
              One bubble for both states: the dots are inside it and the
              answer replaces them in place, so there is no second bubble
              appearing and nothing below it moves except by the height of
              the words themselves. It mounts in the same commit as the
              question, which is well inside the 100ms the brief asks for --
              no timer, because a timer is a way of being late on purpose. */}
          {busy && (
            <div className="msg-in max-w-full space-y-3">
              {stream.text ? (
                <div className="crossfade-in">
                  <div className="space-y-3">
                    <Markdown text={stream.text} />
                  </div>
                </div>
              ) : (
                <ThinkingDots />
              )}
            </div>
          )}
          <div ref={endRef} />
        </div>
      )}

      {debugVisible() && (
        <div className="pointer-events-none fixed left-2 top-2 z-50 rounded-[8px] bg-black/80 px-2 py-1 font-mono text-[10px] leading-tight text-white">
          innerHeight {debug.inner}
          <br />
          vv.height {debug.vv}
          <br />
          vv.offsetTop {debug.offset}
          <br />
          scrollY {debug.scrollY}
          <br />
          keyboard {debug.kb}
        </div>
      )}

      {(error || dictation.error) && (
        <p role="alert" className="mb-3 text-center text-[14px] text-error">
          {error || dictation.error}
        </p>
      )}

      {/* Listening.
      
          Above the composer rather than over the screen: the words appear
          in the box as they are recognised, and covering them would defeat
          the point of watching dictation work. 96px, which is a ring you
          notice without it becoming the screen. */}
      {/* Two states, two visuals, for a reason.
      
          A live conversation gets the orb, which is driven by the actual
          audio -- it swells for whichever side is speaking, so it shows
          the turn-taking rather than announcing a mode. Dictation gets the
          ring and its label, because dictation has nothing to visualise:
          it only ever listens, and the word is the information. */}
      {voice.live && (
        <div className="pointer-events-none mb-1 flex justify-center">
          <VoiceOrbLive level={voice.level} />
        </div>
      )}

      {!voice.live && dictation.listening && (
        <div className="pointer-events-none mb-1 flex justify-center">
          <AiLoader size={96} text="Listening" />
        </div>
      )}

      {/* The composer. Sticky so it stays reachable in a long thread, and
          bottom-0 against a <main> whose own padding already clears the tab
          bar. */}
      <div className="carzbot-composer sticky bottom-0 pt-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            // Typed: the answer stays on the page.
            askedAloud.current = false;
            void send(value);
          }}
          className="carzbot-box relative glass-card rounded-card"
        >
          <label className="sr-only" htmlFor="carzbot-field">
            Ask CarzBot anything
          </label>
          <textarea
            id="carzbot-field"
            ref={fieldRef}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              // Enter sends on a keyboard; Shift+Enter is a new line. A phone
              // keyboard's return key inserts a newline, which is why the send
              // button is a button and not a hint.
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send(value);
              }
            }}
            placeholder="Ask CarzBot anything…"
            rows={1}
            // 16px minimum, or iOS zooms the page when the field takes focus.
            // pr-14 keeps the text clear of the send button now that the
            // button is inside the field's row.
            // pr-24 clears both controls; pr-14 was written for one.
            className="w-full resize-none bg-transparent py-3.5 pl-4 pr-24 text-[16px] leading-relaxed text-foreground outline-none placeholder:text-[var(--color-muted-text)]"
          />
          {/* The controls sit in the field's own row, on the right, rather
              than on a row of their own underneath.
          
              The positioning lives on this wrapper and not on the buttons
              themselves: `.glass-chip` declares position:relative unlayered
              in globals.css, which outranks Tailwind's `absolute`, so a
              chip-styled button cannot position itself. It fell into the
              flow at the bottom-left and made the box 96px tall. */}
          <span className="absolute bottom-[7px] right-[7px] flex items-center gap-1.5">
            {(voiceOffered || dictation.supported) && (
              <button
                type="button"
                onClick={() => {
                  if (voice.live) {
                    voice.stop();
                    return;
                  }
                  if (dictation.listening) {
                    dictation.stop();
                    return;
                  }
                  if (voiceOffered) void voice.start();
                  else dictation.start(value);
                }}
                aria-label={
                  voice.live || dictation.listening
                    ? "Stop"
                    : voiceOffered
                      ? "Talk to CarzBot"
                      : "Dictate your question"
                }
                aria-pressed={voice.live || dictation.listening}
                className={cn(
                  "press flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                  voice.live || dictation.listening
                    ? "bg-carz text-carz-ink"
                    : "glass-chip text-[var(--color-secondary-text)]",
                )}
              >
                {voice.live || dictation.listening ? (
                  <Square className="h-[15px] w-[15px] fill-current" strokeWidth={0} aria-hidden />
                ) : (
                  <Mic className="h-[18px] w-[18px]" strokeWidth={2} aria-hidden />
                )}
              </button>
            )}

            <button
              type="submit"
              disabled={!value.trim() || busy}
              aria-label="Send"
              className={cn(
                "press flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                value.trim() && !busy
                  ? "bg-carz text-carz-ink"
                  : "glass-chip text-[var(--color-muted-text)]",
              )}
            >
              <ArrowUp className="h-[18px] w-[18px]" strokeWidth={2.25} aria-hidden />
            </button>
          </span>
        </form>
      </div>
    </div>
  );
}
