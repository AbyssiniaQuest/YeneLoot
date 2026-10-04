"use client";
import { useState, useEffect } from "react";
import { useRouter } from "next/navigation";
import AssetImage from "./asset-image";
import { toast } from "sonner";
import {
  Plus,
  Pencil,
  Trash2,
  Copy,
  RefreshCw,
  Upload,
  LogOut,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { etb, label } from "@/lib/utils";
import type { Order, Refund, Settings, SystemRequirement } from "@/lib/types";
export async function adminPost(path: string, payload: unknown) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok)
    throw new Error(data.error || "The change could not be saved");
  return data;
}
const names = (s: string) => label(s.replace(/([A-Z])/g, " $1"));
const options: Record<string, string[]> = {
  adapter: ["epic", "manual"],
  verificationProvider: ["MANUAL", "VERIFY_ET", "HTTP"],
  sellerAssignmentMode: ["MANUAL", "AUTO_ASSIGN"],
  status: ["ACTIVE", "PAUSED", "UNAVAILABLE", "MAINTENANCE", "DISABLED"],
  productType: ["ALL", "GAME", "FORTNITE_GIFT", "VBUCKS_SERVICE"],
  pricingMethod: [
    "PERCENTAGE",
    "MULTIPLIER",
    "FIXED_ETB_MARKUP",
    "FIXED_ETB_PRICE",
    "COMBINED",
  ],
  roundingMode: ["NEAREST", "UP", "DOWN"],
  catalogMode: ["ALL_IMPORTED", "APPROVED_ONLY"],
  fulfillmentMode: ["MANUAL", "EPIC_GIFT", "ACCOUNT_SERVICE", "OTHER"],
  defaultFulfillmentMode: ["MANUAL", "EPIC_GIFT", "ACCOUNT_SERVICE", "OTHER"],
  regionPolicy: [
    "ETHIOPIA_ONLY",
    "ALLOW_LIST",
    "BLOCK_LIST",
    "ALL_WITH_WARNING",
  ],
  role: [
    "SUPER_ADMIN",
    "ADMIN",
    "CATALOG_MANAGER",
    "ORDER_MANAGER",
    "CONTENT_MANAGER",
  ],
  phoneField: ["DISABLED", "OPTIONAL", "REQUIRED"],
  emailField: ["DISABLED", "OPTIONAL", "REQUIRED"],
  regionField: ["DISABLED", "OPTIONAL", "REQUIRED"],
  type: [
    "TELEGRAM",
    "WHATSAPP",
    "PHONE",
    "EMAIL",
    "FACEBOOK",
    "INSTAGRAM",
    "TIKTOK",
    "OTHER",
  ],
};
const internal = new Set([
  "id",
  "createdAt",
  "updatedAt",
  "createdBy",
  "updatedBy",
  "lastSyncedAt",
  "lastSourceOriginalUsd",
  "lastSourceSaleUsd",
  "syncStatus",
  "manualPriceUpdatedAt",
  "isFree",
  "discountPercent",
]);
const long = new Set([
  "approvalPendingText",
  "approvalApprovedText",
  "cartIntroText",
  "purchaseNoticeBody",
  "epicNameHelp",
  "linkedNamesDisclaimer",
  "identityConfirmationText",
  "friendInstructions",
  "friendRequestConfirmationText",
  "giftConfirmationText",
  "giftProductNotice",
  "friendWaitingMessage",
  "manualAssignmentMessage",
  "ethiopianAccountNoticeText",
  "ethiopianAccountConfirmationText",
  "fortniteGiftingNoticeText",
  "description",
  "body",
  "instructions",
  "manualInstructions",
  "vbucksInstructions",
  "giftingPolicyText",
  "regionalWarningText",
  "fulfillmentInstructions",
  "notes",
  "manualPriceReason",
  "caption",
]);
const numbers = new Set([
  "minimumUsd",
  "maximumUsd",
  "percentageMarkup",
  "multiplier",
  "fixedEtbMarkup",
  "fixedEtbPrice",
  "minimumFinalEtb",
  "maximumFinalEtb",
  "manualEtbPrice",
  "saleUsdPrice",
]);
export function DynamicFields({
  value,
  onChange,
  fields,
  requiredFields,
}: {
  value: Record<string, unknown>;
  onChange: (value: Record<string, unknown>) => void;
  fields?: string[];
  requiredFields?: string[];
}) {
  return (
    <div className="dynamic-fields">
      {Object.entries(value)
        .filter(
          ([key]) =>
            !internal.has(key) &&
            !(key === "isActive" && "acceptNewOrders" in value) &&
            (!fields || fields.includes(key)),
        )
        .sort(([first], [second]) =>
          fields ? fields.indexOf(first) - fields.indexOf(second) : 0,
        )
        .map(([key, v]) => {
          const update = (next: unknown) => onChange({ ...value, [key]: next });
          if (typeof v === "boolean")
            return (
              <label className="checkbox-row" key={key}>
                <input
                  type="checkbox"
                  checked={v}
                  onChange={(e) => update(e.target.checked)}
                />
                {names(key)}
              </label>
            );
          if (key === "discountRequired")
            return (
              <label key={key}>
                Discount required
                <select
                  value={v === null ? "any" : String(v)}
                  onChange={(e) =>
                    update(
                      e.target.value === "any"
                        ? null
                        : e.target.value === "true",
                    )
                  }
                >
                  <option value="any">Any</option>
                  <option value="true">Discounted only</option>
                  <option value="false">Full price only</option>
                </select>
              </label>
            );
          if (options[key])
            return (
              <label key={key}>
                {names(key)}
                <select
                  value={String(v ?? "")}
                  onChange={(e) => update(e.target.value || null)}
                >
                  {(v === null || key === "fulfillmentMode") && (
                    <option value="">Use default / Any</option>
                  )}
                  {options[key].map((o) => (
                    <option key={o}>{o}</option>
                  ))}
                </select>
              </label>
            );
          if (Array.isArray(v) && key !== "requirements")
            return (
              <label key={key}>
                {names(key)}
                <input
                  value={v.join(", ")}
                  onChange={(e) =>
                    update(
                      e.target.value
                        .split(",")
                        .map((t) => t.trim())
                        .filter(Boolean),
                    )
                  }
                />
                <small>Comma-separated values</small>
              </label>
            );
          if (key === "requirements")
            return (
              <RequirementsEditor
                key={key}
                requirements={v as SystemRequirement[]}
                onChange={update}
              />
            );
          if (typeof v === "number" || numbers.has(key))
            return (
              <label key={key}>
                {names(key)}
                <input
                  type="number"
                  step="any"
                  value={v === null ? "" : String(v)}
                  onChange={(e) =>
                    update(
                      e.target.value === "" ? null : Number(e.target.value),
                    )
                  }
                />
                {v === null && (
                  <small>Blank means automatic / no constraint</small>
                )}
              </label>
            );
          if (long.has(key))
            return (
              <label className="wide" key={key}>
                {names(key)}
                <textarea
                  rows={4}
                  value={String(v ?? "")}
                  onChange={(e) => update(e.target.value)}
                  required={requiredFields?.includes(key)}
                />
              </label>
            );
          return (
            <label key={key}>
              {names(key)}
              <input
                value={String(v ?? "")}
                onChange={(e) =>
                  update(v === null && !e.target.value ? null : e.target.value)
                }
                required={requiredFields?.includes(key)}
              />
              {/At$|From$|Until$/.test(key) && (
                <small>
                  ISO date, e.g. 2026-10-01T00:00:00Z; blank for no limit
                </small>
              )}
            </label>
          );
        })}
    </div>
  );
}
export function EntityEditor({
  collection,
  record,
  title,
  create = false,
  duplicate = false,
}: {
  collection: string;
  record: object;
  title: string;
  create?: boolean;
  duplicate?: boolean;
}) {
  const [value, setValue] = useState<Record<string, unknown>>({ ...record }),
    [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const router = useRouter();
  const paymentFields = [
    "verificationProvider",
    "name",
    "accountName",
    "accountIdentifier",
    "instructions",
    "icon",
    "isEnabled",
    "sortOrder",
  ];
  const paymentProvider = value.verificationProvider === "VERIFY_ET" ? "VERIFY_ET" : value.verificationProvider === "HTTP" ? "HTTP" : "MANUAL";
  return (
    <Dialog open={open} onOpenChange={(nextOpen) => {
      if (nextOpen && create) setValue({ ...record });
      setOpen(nextOpen);
    }}>
      <DialogTrigger asChild>
        <Button variant={create ? "default" : "outline"} size="sm">
          {create ? (
            <Plus size={15} />
          ) : duplicate ? (
            <Copy size={14} />
          ) : (
            <Pencil size={14} />
          )}{" "}
          {create ? "Add" : duplicate ? "Duplicate" : "Edit"}
          {create ? ` ${title}` : ""}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle className="dialog-title">
          {create ? "Add" : duplicate ? "Duplicate" : "Edit"} {title}
        </DialogTitle>
        <DialogDescription className="help-text">
          Changes take effect after saving. Existing order prices stay fixed.
        </DialogDescription>
        <form
          className="form-stack"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              const payload: Record<string, unknown> = {
                ...value,
                ...(create || duplicate ? { id: crypto.randomUUID() } : {}),
              };
              if (
                collection === "contactMethods" &&
                payload.type === "TELEGRAM"
              )
                payload.url = `https://t.me/${String(payload.value).replace(/^@/, "")}`;
              for (const key of Object.keys(payload)) {
                if (
                  payload[key] === "" &&
                  (/At$|From$|Until$/.test(key) ||
                    ["productId", "accountReference"].includes(key))
                )
                  payload[key] = null;
              }
              await adminPost("/api/admin/entities", {
                collection,
                action: "save",
                value: payload,
              });
              toast.success("Saved successfully");
              setOpen(false);
              router.refresh();
            } catch (e) {
              setError(e instanceof Error ? e.message : "Save failed");
            } finally {
              setBusy(false);
            }
          }}
        >
          <DynamicFields
            value={value}
            onChange={(next) => {
              if (collection === "paymentMethods" &&
                  next.verificationProvider === "VERIFY_ET" &&
                  (!value.verificationReceiverIdentifier || value.verificationReceiverIdentifier === value.accountIdentifier) &&
                  (next.accountIdentifier !== value.accountIdentifier || next.verificationProvider !== value.verificationProvider))
                next.verificationReceiverIdentifier = next.accountIdentifier;
              setValue(next);
            }}
            requiredFields={
              collection === "paymentMethods"
                ? [
                    "name",
                    "accountName",
                    "accountIdentifier",
                    ...(paymentProvider !== "MANUAL"
                      ? ["referenceNamespace", "verificationReceiverIdentifier", ...(paymentProvider === "VERIFY_ET" ? ["verificationBank"] : [])]
                      : []),
                  ]
                : undefined
            }
            fields={
              collection === "paymentMethods"
                ? paymentProvider !== "MANUAL"
                  ? [...paymentFields, "referenceNamespace", "verificationReceiverIdentifier", ...(paymentProvider === "VERIFY_ET" ? ["verificationBank"] : [])]
                  : paymentFields
                : collection === "requirementConfigs"
                ? Object.keys(value).filter(
                    (key) => key !== "requireTelegramUsername",
                  )
                : collection === "contactMethods" && value.type === "TELEGRAM"
                  ? ["type", "label", "value", "isEnabled", "sortOrder"]
                  : undefined
            }
          />
          {Boolean(value.imageUrl || value.coverImage || value.image) && (
            <div className="admin-image-preview">
              <AssetImage
                src={String(value.imageUrl || value.coverImage || value.image)}
                alt="Image preview before saving"
                fill
                sizes="500px"
                unoptimized
              />
            </div>
          )}
          {["proofs", "games", "packages"].includes(collection) && (
            <UploadControl
              onUploaded={(url) =>
                setValue({
                  ...value,
                  [collection === "proofs"
                    ? "imageUrl"
                    : collection === "games"
                      ? "coverImage"
                      : "image"]: url,
                })
              }
            />
          )}{" "}
          {error && (
            <div className="error-notice" role="alert">
              {error}
            </div>
          )}
          <Button type="submit" loading={busy} disabled={busy}>
            {busy ? "Saving…" : "Save changes"}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
export function DeleteRecord({
  collection,
  id,
}: {
  collection: string;
  id: string;
}) {
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    router = useRouter();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label="Delete record">
          <Trash2 size={15} />
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle className="dialog-title">Delete this record?</DialogTitle>
        <DialogDescription>
          This removes the record from store configuration. Existing order
          snapshots are retained.
        </DialogDescription>
        <div className="button-row">
          <Button variant="outline" onClick={() => setOpen(false)}>
            Keep record
          </Button>
          <Button
            variant="destructive"
            loading={busy} disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await adminPost("/api/admin/entities", {
                  collection,
                  action: "delete",
                  value: id,
                  confirmed: true,
                });
                setOpen(false);
                toast.success("Record deleted");
                router.refresh();
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Delete failed");
              } finally {
                setBusy(false);
              }
            }}
          >
            Delete
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
export function ActionButton({
  url,
  payload,
  children,
  success = "Saved",
  variant = "outline",
  disabled = false,
}: {
  url: string;
  payload: unknown;
  children: React.ReactNode;
  success?: string;
  variant?: "outline" | "default" | "ghost";
  disabled?: boolean;
}) {
  const router = useRouter(),
    [busy, setBusy] = useState(false);
  return (
    <Button
      size="sm"
      variant={variant}
      loading={busy} disabled={busy || disabled}
      onClick={async () => {
        setBusy(true);
        try {
          await adminPost(url, payload);
          toast.success(success);
          router.refresh();
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Action failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      {busy ? <RefreshCw className="spin" size={14} /> : null}
      {children}
    </Button>
  );
}
export function Logout() {
  const router = useRouter();
  return (
    <button
      className="logout"
      onClick={async () => {
        await adminPost("/api/auth/logout", {});
        router.replace("/admin/login");
        router.refresh();
      }}
    >
      <LogOut size={16} /> Sign out
    </button>
  );
}
export function SettingsForm({
  settings,
  fields,
  title,
}: {
  settings: Settings;
  fields: string[];
  title: string;
}) {
  const [value, setValue] = useState<Record<string, unknown>>({ ...settings }),
    [busy, setBusy] = useState(false),
    router = useRouter();
  return (
    <form
      className="panel form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await adminPost("/api/admin/entities", {
            collection: "settings",
            action: "settings",
            value,
          });
          toast.success("Settings saved");
          router.refresh();
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Save failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>{title}</h2>
      <DynamicFields value={value} onChange={setValue} fields={fields} />
      {fields.includes("logoUrl") && (
        <UploadControl
          onUploaded={(url) => setValue({ ...value, logoUrl: url })}
        />
      )}
      <Button loading={busy} disabled={busy} type="submit">
        Save {title.toLowerCase()}
      </Button>
    </form>
  );
}
/**
 * The store's USD→ETB rate, editable where prices are managed. Saving reprices
 * every game that follows the pricing rules at once; V-Bucks packages and Item
 * Shop gifts are priced separately and do not change.
 */
export function ExchangeRateEditor({ rate }: { rate: number }) {
  const [value, setValue] = useState(String(rate)),
    [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false),
    router = useRouter();
  const next = Math.round(Number(value) * 100) / 100,
    valid = Number.isFinite(next) && next >= 1 && next <= 10000,
    changed = valid && next !== rate,
    change = valid ? ((next - rate) / rate) * 100 : 0;
  return (
    <section className="panel exchange-rate-panel">
      <form
        className="exchange-rate-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (changed) setOpen(true);
        }}
      >
        <label>
          Exchange rate (ETB per 1 USD)
          <input
            type="number"
            inputMode="decimal"
            min={1}
            max={10000}
            step="0.01"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-describedby="exchange-rate-help"
          />
        </label>
        <Button type="submit" disabled={!changed}>
          Save rate
        </Button>
      </form>
      <p id="exchange-rate-help" className="help-text">
        Saving reprices every game that follows the pricing rules straight away.
        Games with a manual price or a fixed ETB price keep it. V-Bucks packages
        and Fortnite item prices are not affected. Orders already placed keep
        the price they were created with.
      </p>
      <p className="help-text">
        Higher priority wins within the same rule level. Ties use the rule ID.
      </p>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="dialog-title">
            Change the exchange rate?
          </DialogTitle>
          <DialogDescription>
            {rate} → {next} ETB per USD ({change >= 0 ? "+" : ""}
            {change.toFixed(1)}%). Game prices that follow the pricing rules
            change by about the same amount as soon as you confirm. V-Bucks and
            Fortnite item prices stay as they are.
          </DialogDescription>
          <div className="button-row">
            <Button variant="outline" onClick={() => setOpen(false)}>
              Keep {rate}
            </Button>
            <Button
              loading={busy}
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await adminPost("/api/admin/entities", {
                    collection: "settings",
                    action: "exchange-rate",
                    value: { usdToEtbRate: next },
                    confirmed: true,
                  });
                  setOpen(false);
                  toast.success(`Exchange rate is now ${next} ETB / USD`);
                  router.refresh();
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : "Save failed");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Change rate
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}
export function PriceTester({
  games,
}: {
  games: { id: string; title: string }[];
}) {
  const [result, setResult] = useState<Record<string, unknown> | null>(null),
    [busy, setBusy] = useState(false),
    [query, setQuery] = useState(""),
    [matches, setMatches] = useState(games);
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(`/api/admin/catalog-search?q=${encodeURIComponent(query)}`, { signal: controller.signal });
        if (response.ok) setMatches((await response.json()).items);
      } catch { /* Aborted searches retain the last result. */ }
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, games]);
  return (
    <section className="panel">
      <h2>Test a price</h2>
      <p className="help-text">
        See exactly how a selling price is calculated. Choosing a game includes
        its manual override and specific rules.
      </p>
      <form
        className="price-tester"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          const form = new FormData(e.currentTarget);
          try {
            setResult(
              await adminPost("/api/admin/price-test", {
                usd: Number(form.get("usd")),
                sale: form.get("sale") === "" ? null : Number(form.get("sale")),
                gameId: String(form.get("gameId")) || undefined,
              }),
            );
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Test failed");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Original USD
          <input
            type="number"
            name="usd"
            defaultValue={8}
            min={0}
            step=".01"
            required
          />
        </label>
        <label>
          Sale USD (optional)
          <input type="number" name="sale" min={0} step=".01" />
        </label>
        <label>
          Find game context
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search games" maxLength={100} />
        </label>
        <label>
          Game context
          <select name="gameId">
            <option value="">Generic price</option>
            {(query ? matches : games).map((g) => (
              <option value={g.id} key={g.id}>
                {g.title}
              </option>
            ))}
          </select>
        </label>
        <Button loading={busy} disabled={busy} type="submit">
          Calculate
        </Button>
      </form>
      {result && (
        <div className="price-breakdown" aria-live="polite">
          {[
            ["Source price", `$${result.source}`],
            ["Exchange rate", result.exchangeRate],
            ["Matched rule", result.ruleName],
            ["Priority", result.manual ? "Manual (highest)" : result.priority],
            ["Converted base", etb(Number(result.convertedBase))],
            ["Markup", etb(Number(result.markup))],
            ["Fixed adjustment", etb(Number(result.fixedAdjustment))],
            ["Before rounding", etb(Number(result.raw))],
            ["Rounding / bounds", etb(Number(result.rounding))],
            ["Final selling price", etb(Number(result.final))],
          ].map(([key, value]) => (
            <div key={String(key)}>
              <span>{String(key)}</span>
              <strong>{String(value)}</strong>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
export function UploadControl({
  onUploaded,
}: {
  onUploaded: (url: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <label className="upload-control">
      <Upload size={20} />
      {busy ? "Uploading…" : "Upload JPG, PNG, or WebP · max 5 MB"}
      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        disabled={busy}
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          setBusy(true);
          try {
            const form = new FormData();
            form.append("file", file);
            const res = await fetch("/api/admin/upload", {
                method: "POST",
                body: form,
              }),
              data = await res.json();
            if (!res.ok) throw new Error(data.error);
            onUploaded(data.url);
            toast.success(
              "Image uploaded. Review private details before approval.",
            );
          } catch (e) {
            toast.error(e instanceof Error ? e.message : "Upload failed");
          } finally {
            setBusy(false);
          }
        }}
      />
    </label>
  );
}
export function OrderActions({
  order,
  refunds,
}: {
  order: Order;
  refunds: Refund[];
}) {
  const [busy, setBusy] = useState(false),
    [action, setAction] = useState("note"),
    router = useRouter();
  return (
    <form
      className="panel form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = new FormData(e.currentTarget),
          data = Object.fromEntries(form);
        setBusy(true);
        try {
          await adminPost("/api/admin/orders", {
            orderId: order.id,
            ...data,
            confirmed: data.confirmed === "on",
            amount: data.amount ? Number(data.amount) : undefined,
            friendRequestSentAt: data.friendRequestSentAt
              ? new Date(String(data.friendRequestSentAt)).toISOString()
              : undefined,
          });
          toast.success("Order updated");
          router.refresh();
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Update failed");
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Additional order actions</h2>
      {action === "complete" && order.customerId && (
        <label className="checkbox-row">
          <input name="confirmed" type="checkbox" required />
          <span>
            I have sent the delivery in the order conversation and confirmed
            fulfillment.
          </span>
        </label>
      )}
      <label>
        Action
        <select
          name="action"
          value={action}
          onChange={(e) => setAction(e.target.value)}
        >
          {!order.customerId && (
            <>
              <option value="verify-payment">Verify payment</option>
              <option value="pending-payment">
                Mark payment pending review
              </option>
              <option value="reject-payment">Reject payment</option>
            </>
          )}
          <option value="verify-friendship">Verify friendship manually</option>
          <option value="record-friendship">Record friend request time</option>
          <option value="processing">Mark processing</option>
          <option value="complete">Mark completed</option>
          <option value="cancel">Cancel order</option>
          <option value="fail">Record fulfillment failure</option>
          <option value="status">Update queue status</option>
          <option value="note">Save admin note</option>
          <option value="refund">Create refund</option>
          <option value="process-refund">Process refund</option>
          <option value="complete-refund">Complete refund</option>
          <option value="reject-refund">Reject refund</option>
        </select>
      </label>
      <div className="dynamic-fields">
        {action === "record-friendship" && (
          <label>
            Friend request sent at
            <input name="friendRequestSentAt" type="datetime-local" />
            <small>Your local time; saved in UTC.</small>
          </label>
        )}
        {action === "status" && (
          <label>
            Queue status
            <select name="status">
              <option value="">Select when updating status</option>
              {[
                "NEW",
                "WAITING_FOR_CUSTOMER",
                "WAITING_FOR_FRIENDSHIP",
                "READY_FOR_VERIFICATION",
                "PAYMENT_PENDING",
                "PAYMENT_REVIEW",
                "QUEUED",
              ].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
        )}
        {action === "refund" && (
          <label>
            Refund amount (ETB)
            <input
              name="amount"
              type="number"
              step=".01"
              min=".01"
              max={order.etbTotal}
            />
          </label>
        )}
        {["fail", "refund"].includes(action) && (
          <label>
            Failure / refund reason
            <select name="reason">
              <option value="">Choose a reason when needed</option>
              {[
                "REGION_RESTRICTION",
                "REGIONAL_RESTRICTION",
                "RECIPIENT_OWNS_ITEM",
                "PRODUCT_UNAVAILABLE",
                "FRIENDSHIP_NOT_ELIGIBLE",
                "SELLER_LIMIT",
                "PAYMENT_PROBLEM",
                "FULFILLMENT_FAILED",
                "DUPLICATE_PAYMENT",
                "CUSTOMER_REQUEST",
                "OTHER",
              ].map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
        )}
        {["process-refund", "complete-refund", "reject-refund"].includes(
          action,
        ) && (
          <label>
            Refund record
            <select name="refundId">
              <option value="">Choose a refund to update</option>
              {refunds
                .filter((r) => !["COMPLETED", "REJECTED"].includes(r.status))
                .map((r) => (
                  <option key={r.id} value={r.id}>
                    {etb(r.amountEtb)} · {r.status}
                  </option>
                ))}
            </select>
          </label>
        )}
        {[
          "verify-payment",
          "refund",
          "process-refund",
          "complete-refund",
        ].includes(action) && (
          <label>
            Payment / refund reference
            <input name="reference" maxLength={200} />
          </label>
        )}
      </div>
      <label>
        Admin note
        <textarea
          name="note"
          maxLength={4000}
          defaultValue={order.adminNotes}
        />
      </label>
      <p className="help-text">
        Verify a payment only after checking the actual account. Complete a
        refund only after making the transfer. No automatic transfer occurs
        here.
      </p>
      <Button type="submit" loading={busy} disabled={busy}>
        Apply action
      </Button>
    </form>
  );
}
export function StaffInvite() {
  const router = useRouter();
  return (
    <form
      className="panel form-stack"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await adminPost(
            "/api/admin/staff",
            Object.fromEntries(new FormData(e.currentTarget)),
          );
          toast.success("Staff invitation sent");
          router.refresh();
        } catch (e) {
          toast.error(e instanceof Error ? e.message : "Invite failed");
        }
      }}
    >
      <h2>Invite staff</h2>
      <div className="dynamic-fields">
        <label>
          Email
          <input name="email" type="email" required />
        </label>
        <label>
          Display name
          <input name="displayName" required />
        </label>
        <label>
          Role
          <select name="role">
            {options.role.map((r) => (
              <option key={r}>{r}</option>
            ))}
          </select>
        </label>
      </div>
      <Button type="submit">Send invitation</Button>
    </form>
  );
}

function RequirementsEditor({
  requirements,
  onChange,
}: {
  requirements: SystemRequirement[];
  onChange: (value: SystemRequirement[]) => void;
}) {
  return (
    <>
      {(["MINIMUM", "RECOMMENDED"] as const).map((type) => (
        <fieldset className="requirement-editor" key={type}>
          <legend>
            {type === "MINIMUM"
              ? "Minimum requirements"
              : "Recommended requirements"}
          </legend>
          <div className="dynamic-fields">
            {(
              [
                "os",
                "processor",
                "memory",
                "graphics",
                "storage",
                "additionalNotes",
              ] as const
            ).map((field) => (
              <label key={field}>
                {field === "os" ? "Operating system" : names(field)}
                <input
                  value={
                    requirements.find((r) => r.type === type)?.[field] ?? ""
                  }
                  onChange={(e) => {
                    const existing = requirements.find(
                      (r) => r.type === type,
                    ) ?? { type };
                    onChange([
                      ...requirements.filter((r) => r.type !== type),
                      { ...existing, [field]: e.target.value },
                    ]);
                  }}
                />
              </label>
            ))}
          </div>
        </fieldset>
      ))}
    </>
  );
}
