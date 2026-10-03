export default function AdminLoading() {
  return (
    <div aria-label="Loading admin page" aria-busy="true" role="status">
      <div className="skeleton" style={{ height: 16, width: 140, marginBottom: 14 }} />
      <div className="skeleton" style={{ height: 38, width: "min(420px, 80%)", marginBottom: 12 }} />
      <div className="skeleton" style={{ height: 18, width: "min(560px, 100%)", marginBottom: 26 }} />
      <div style={{ display: "grid", gap: 14 }}>
        {[1, 2, 3].map((i) => (
          <div key={i} className="skeleton" style={{ height: 120, borderRadius: 16 }} />
        ))}
      </div>
    </div>
  );
}
