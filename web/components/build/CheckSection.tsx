/**
 * One block of the builder's Checks panel (rail and phone sheet): a hairline above, a small-caps title.
 *
 *   <CheckSection title="Mana">…</CheckSection>
 *
 * Why its own file: the Checks tab (Checks.tsx) and the next-step tabs (Advice.tsx) share the same look.
 */
export default function CheckSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="panel-thin pt-2 pb-4">
      <h3 className="micro mb-1.5">{title}</h3>
      {children}
    </section>
  );
}
