import Link from "next/link";
export default function NotFound() {
  return (
    <main id="main" className="empty-state">
      <h1>This loot is out of reach.</h1>
      <p>This page or product isn’t available.</p>
      <Link prefetch={false} className="button button-primary" href="/games">
        Explore games
      </Link>
    </main>
  );
}
