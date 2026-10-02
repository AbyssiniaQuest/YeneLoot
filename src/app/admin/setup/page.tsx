import { StaffSetup } from "@/components/staff-setup";
export default function Setup() {
  return (
    <main id="main" className="login-page">
      <div className="panel">
        <h1>Set your staff password.</h1>
        <p>Use the secure invitation link sent to your email.</p>
        <StaffSetup />
      </div>
    </main>
  );
}
