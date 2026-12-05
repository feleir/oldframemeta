/**
 * The credit TopDeck.gg's Developer Terms ask for wherever its data is shown (event and deck pages of its
 * events, the matchups, the win rates that use paper events): "Data provided by TopDeck.gg", linked.
 *
 *   <TopDeckCredit />                 a muted line of its own
 *   <TopDeckCredit inline />          the words only, inside a sentence
 */
export default function TopDeckCredit({ inline = false, className = "" }: { inline?: boolean; className?: string }) {
  const words = (
    <>
      Data provided by{" "}
      <a className="link" href="https://topdeck.gg">
        TopDeck.gg
      </a>
    </>
  );
  if (inline) return words;
  return <p className={`text-[13px] text-muted ${className}`.trim()}>{words}.</p>;
}
