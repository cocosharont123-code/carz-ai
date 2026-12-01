import { CarzBotChat } from "@/components/carzbot/carzbot-chat";

/**
 * The mark is on screen the moment the page is, so it is fetched with the
 * HTML rather than when React gets round to the <img>. React hoists this
 * into <head>.
 */
function MarkPreload() {
  return <link rel="preload" as="image" href="/carzbot-mark.png" fetchPriority="high" />;
}

export const metadata = { title: "CarzBot — Carz AI" };

/**
 * CarzBot.
 *
 * A chat, not the morph orb that used to live here: the orb answered one
 * question and had nowhere to put a second, while the route behind it has
 * always taken a transcript. §4 -- this main is the shell's one scroller, and
 * the thread grows inside it with the composer stuck to its bottom.
 */
export default function CarzBotPage() {
  return (
    <main className="h-full w-full">
      <MarkPreload />
      <CarzBotChat />
    </main>
  );
}
