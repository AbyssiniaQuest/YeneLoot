export default function CheckoutLoading() {
  return (
    <div aria-label="Loading checkout" aria-busy="true" role="status">
      <div className="skeleton" style={{ height: 14, width: 150, margin: "26px 0 18px" }} />
      <div className="skeleton" style={{ height: 44, width: "min(340px, 80%)", marginBottom: 22 }} />
      <div className="skeleton" style={{ height: 120, borderRadius: 16, marginBottom: 14 }} />
      <div className="skeleton" style={{ height: 220, borderRadius: 16, marginBottom: 14 }} />
      <div className="skeleton" style={{ height: 52, borderRadius: 12 }} />
    </div>
  );
}
