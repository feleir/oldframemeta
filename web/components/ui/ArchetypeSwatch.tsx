import { archetypeColorVar } from "@/lib/archetype-colors";

/** Small square in the archetype's pinned colour (decorative: always next to the name). */
export default function ArchetypeSwatch({ name, className = "" }: { name: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-block h-2.5 w-2.5 shrink-0 rounded-[3px] align-middle ${className}`}
      style={{ background: archetypeColorVar(name) }}
    />
  );
}
