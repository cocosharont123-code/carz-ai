import { cn } from "@/lib/utils";

/**
 * CarzBot's face, as drawing rather than as pixels.
 *
 * It was a PNG, which is the right thing for an app icon and the wrong
 * thing for a face: eyes baked into a bitmap cannot blink. The same tile
 * and the same two eyes, as an SVG whose parts can move -- and at a few
 * hundred bytes it also beats fetching a 25kB image for a 28px mark.
 *
 * The proportions are the supplied mark's: a 26% corner radius, eyes 8.4%
 * wide and 19% tall, centred at 27.8% and 72.2% across and 56.8% down.
 *
 * Two states:
 *
 *  - at rest it blinks, on a long cycle with a double-blink in it, because
 *    a face that blinks on a metronome reads as a loading spinner;
 *  - while it is thinking the eyes glance left and right, which is the
 *    whole reason for doing this as a drawing: the mark in the header says
 *    the thing is working without a second indicator anywhere.
 *
 * Both are transforms on two small shapes, per §1, and both stop dead
 * under prefers-reduced-motion -- see globals.css.
 */
export function CarzBotMark({
  size,
  thinking = false,
  className,
}: {
  size: number;
  thinking?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 100 100"
      width={size}
      height={size}
      className={cn("carzbot-face", thinking && "is-thinking", className)}
      aria-hidden
      focusable="false"
    >
      <rect x="0" y="0" width="100" height="100" rx="26" ry="26" fill="#ffffff" />
      {/* The eyes travel together, so the glance is one transform on the
          pair and the blink is one on each. */}
      <g className="carzbot-eyes">
        <rect className="carzbot-eye" x="23.6" y="47.3" width="8.4" height="19" rx="4.2" />
        <rect className="carzbot-eye" x="68" y="47.3" width="8.4" height="19" rx="4.2" />
      </g>
    </svg>
  );
}
