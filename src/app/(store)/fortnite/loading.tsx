export default function FortniteLoading() {
  return (
    <div aria-label="Loading item shop" aria-busy="true" role="status">
      <div className="skeleton" style={{ height: 14, width: 120, margin: "26px 0 14px" }} />
      <div className="skeleton" style={{ height: 40, width: "min(320px, 70%)", marginBottom: 22 }} />
      <div className="skeleton" style={{ height: 52, borderRadius: 12, marginBottom: 20 }} />
      <div className="shop-grid">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="skeleton" style={{ height: 270, borderRadius: 8 }} />
        ))}
      </div>
    </div>
  );
}
