import { cn } from "@/lib/utils";

/**
 * The glowing ring with pulsing letters, from the supplied component.
 *
 * Three things about it changed, and each one would have broken something
 * if it had not.
 *
 * It is not full-screen. The original is `fixed inset-0 z-50` over a
 * gradient, which is right for "Generating" across a whole page and wrong
 * for dictation: covering the screen hides the words appearing in the box,
 * which is the one thing you need to watch while speaking. This renders
 * where it is put.
 *
 * It is not blue. §7 and §9 of this project's rules ban blue and neon
 * outright, and the palette is black, charcoal and white by design. The
 * ring keeps its shape, its rotation and its layered inset glow -- the
 * depth comes from the same four shadows -- in white at low alpha. Say the
 * word and the blue goes back in; it is two lines.
 *
 * The keyframes are in globals.css rather than a <style jsx> block. Every
 * other animation in this app lives there, a styled-jsx block ships its CSS
 * per instance, and the original's `@media (prefers-color-scheme: dark)`
 * override would have fought the app's own theme switch, which is a class
 * on <html> and not a media query.
 */
export function Component({
  size = 180,
  text = "Generating",
  className,
}: {
  size?: number;
  text?: string;
  className?: string;
}) {
  return (
    <div
      className={cn("relative flex select-none items-center justify-center", className)}
      style={{ width: size, height: size }}
      role="status"
      aria-label={text}
    >
      {text.split("").map((letter, i) => (
        <span
          key={i}
          aria-hidden
          className="ai-loader-letter inline-block text-[13px] font-semibold tracking-wide text-foreground"
          style={{ animationDelay: `${i * 0.1}s` }}
        >
          {/* A space collapses in an inline-block, and the word needs its
              gaps to stay a word. */}
          {letter === " " ? " " : letter}
        </span>
      ))}
      <div aria-hidden className="ai-loader-ring absolute inset-0 rounded-full" />
    </div>
  );
}
