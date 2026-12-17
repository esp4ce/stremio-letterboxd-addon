const STEPS = ["Connect", "Choose", "Install"] as const;

/**
 * Step progress shown under the header of a setup flow: by default the three
 * configuration steps (connect, choose, install); Unseen's setup passes its own.
 */
export function ConfigureSteps({ current, steps = STEPS }: { current: number; steps?: readonly string[] }) {
  return (
    <nav aria-label="Setup progress" className="mx-auto w-full max-w-[1600px] px-4 pb-3 sm:px-6 lg:px-8">
      <ol className="grid gap-2" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((label, index) => {
          const step = index + 1;
          const done = step < current;
          const active = step === current;
          return (
            <li key={label} aria-current={active ? "step" : undefined} className="min-w-0">
              <div className={`h-1 rounded-full transition-colors ${done || active ? "bg-foreground" : "bg-line-strong"}`} />
              <span className="sr-only">
                {label}
                {done ? " (done)" : ""}
              </span>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
