import { Send, ArrowUpRight } from "lucide-react";
import { readStorefrontState as readState } from "@/server/catalog";
import { communicationUrl } from "@/lib/business";
export const metadata = { title: "Contact" };
export default async function Contact() {
  const s = await readState(),
    content = s.content.find((c) => c.key === "contact" && c.isEnabled),
    contacts = s.contactMethods
      .filter((c) => c.isEnabled)
      .sort(
        (a, b) =>
          Number(b.isPrimary) - Number(a.isPrimary) ||
          a.sortOrder - b.sortOrder,
      );
  return (
    <>
      <div className="route-heading">
        <span className="eyebrow">A REAL PERSON ON THE OTHER SIDE</span>
        <h1>{content?.title || "Let’s talk."}</h1>
        <p>{content?.body}</p>
      </div>
      <div className="contact-grid">
        {contacts.map((c) => (
          <a
            className="panel contact-card"
            key={c.id}
            href={communicationUrl(
              c,
              `Hello ${s.settings.storeName}, I have a question.`,
            )}
            target="_blank"
            rel="noreferrer"
          >
            <Send />
            <h2>{c.label}</h2>
            <p>{c.value}</p>
            <span className="text-link">
              {c.isPrimary ? "Our primary channel" : "Get in touch"}
              <ArrowUpRight size={18} />
            </span>
          </a>
        ))}
      </div>
      {!contacts.length && (
        <div className="empty-state">
          <h2>Contact channels are being set up</h2>
          <p>
            The owner hasn’t enabled a communication method yet. Please check
            back before making a payment.
          </p>
        </div>
      )}
    </>
  );
}
