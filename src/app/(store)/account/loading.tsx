export default function AccountLoading() {
  return (
    <div aria-label="Loading your account" aria-busy="true" role="status">
      <div className="skeleton" style={{ height: 40, width: "min(300px, 70%)", margin: "28px 0 20px" }} />
      <div style={{ display: "grid", gap: 12 }}>
        {[1, 2, 3].map((i) => (
          <div key={i} className="skeleton" style={{ height: 96, borderRadius: 14 }} />
        ))}
      </div>
    </div>
  );
}
