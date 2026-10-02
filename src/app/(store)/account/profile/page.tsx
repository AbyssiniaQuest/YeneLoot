import { customerPage } from "@/server/portal-page";
import { readOperationalState as readState } from "@/server/repository";
import { ProfileForm } from "@/components/portal-account";
import { safeNext } from "@/server/customer-auth";
export default async function Profile({searchParams}:{searchParams:Promise<{next?:string}>}) {
  const query=await searchParams;
  const p = await customerPage("/account/profile"),
    s = await readState();
  return (
    <ProfileForm
      next={query.next ? safeNext(query.next) : undefined}
      profile={{
        username: p.username,
        displayName: p.displayName,
        phone: p.phone,
        telegramUsername: p.telegramUsername,
        gamingAccounts: p.gamingAccounts,
      }}
      platforms={s.identityPlatforms
        .filter((p) => p.isEnabled)
        .map((p) => ({ id: p.id, name: p.name }))}
    />
  );
}
