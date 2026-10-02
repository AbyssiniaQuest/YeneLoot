import { notFound } from "next/navigation";
import { customerPage } from "@/server/portal-page";
import { readOperationalState as readState } from "@/server/repository";
import { conversationView } from "@/server/portal-view";
import { PortalChat } from "@/components/portal-chat";
export default async function Chat({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params,
    p = await customerPage(`/account/chats/${id}`),
    s = await readState(),
    c = s.conversations.find((c) => c.id === id && c.customerId === p.id);
  if (!c) notFound();
  return (
    <PortalChat
      initial={conversationView(s, c, { kind: "CUSTOMER", id: p.id })}
    />
  );
}
