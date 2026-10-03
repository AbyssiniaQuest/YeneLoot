export default function GamesLoading() {
  return (
    <div aria-label="Loading games" aria-busy="true" role="status">
      <div className="skeleton" style={{ height: 14, width: 140, margin: "26px 0 14px" }} />
      <div className="skeleton" style={{ height: 40, width: "min(380px, 80%)", marginBottom: 22 }} />
      <div className="skeleton" style={{ height: 150, borderRadius: 16, marginBottom: 22 }} />
      <div className="game-grid">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="skeleton" style={{ aspectRatio: "3 / 4.6" }} />
        ))}
      </div>
    </div>
  );
}
