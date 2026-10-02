export default function Loading() {
  return (
    <div aria-label="Loading store" aria-busy="true">
      <div className="skeleton" style={{ height: 420, margin: "25px 0" }} />
      <div className="game-grid">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="skeleton" style={{ height: 250 }} />
        ))}
      </div>
    </div>
  );
}
