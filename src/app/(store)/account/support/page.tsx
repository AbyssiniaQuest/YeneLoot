import { customerPage } from "@/server/portal-page";
import { readOperationalState as readState } from "@/server/repository";
import { activeTelegramContacts } from "@/lib/support-routing";
import { SupportForm } from "@/components/portal-account";
export default async function Support() {
  await customerPage("/account/support");
  const s = await readState();
  return (
    <div className="form-stack">
      <SupportForm />
      <section className="panel">
        <h3>Other ways to reach us</h3>
        <p>
          Your order conversations stay on YeneLoot. Telegram is also available
          for general help.
        </p>
        {activeTelegramContacts(s).map((c) => (
          <p key={c.id}>
            <a
              href={`https://t.me/${c.value.replace(/^@/, "")}`}
              target="_blank"
              rel="noreferrer"
            >
              {c.label || c.value}
            </a>
          </p>
        ))}
      </section>
    </div>
  );
}
