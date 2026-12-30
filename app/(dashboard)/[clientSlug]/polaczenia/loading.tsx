// Three card placeholders while the connections load (a few Supabase reads).
export default function Loading() {
  return (
    <div className="space-y-6 px-4 pb-6 pt-6 sm:px-6 md:pt-8" aria-busy="true" aria-label="Wczytywanie połączeń">
      <div className="space-y-2">
        <div className="h-8 w-48 animate-pulse rounded-full bg-chip motion-reduce:animate-none" />
        <div className="h-4 w-full max-w-xl animate-pulse rounded-full bg-chip motion-reduce:animate-none" />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        {[0, 1, 2].map((i) => (
          <div key={i} className="h-96 animate-pulse rounded-card bg-chip motion-reduce:animate-none" />
        ))}
      </div>
    </div>
  );
}
