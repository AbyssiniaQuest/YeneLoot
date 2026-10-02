import Link from "next/link";
import { redirect } from "next/navigation";
import { currentAdmin, localCredentials } from "@/server/auth";
import { isDemo } from "@/server/repository";
import { Brand } from "@/components/store";
import { LoginForm } from "@/components/login";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "Admin sign in",
  robots: { index: false, follow: false },
};
export default async function Login() {
  if (await currentAdmin()) redirect("/admin");
  if (isDemo()) localCredentials();
  return (
    <main id="main" className="login-page">
      <Brand />
      <div className="panel">
        <span className="eyebrow">STORE OPERATIONS</span>
        <h1>Welcome back.</h1>
        <p>Sign in with your administrator account.</p>
        <LoginForm />
        {isDemo() && (
          <p className="help-text">
            Local development: credentials are in{" "}
            <code>.data/dev-admin.json</code>. This login is for staff only.
          </p>
        )}
      </div>
      <Link prefetch={false} href="/" className="text-link">
        ← Back to the store
      </Link>
    </main>
  );
}
