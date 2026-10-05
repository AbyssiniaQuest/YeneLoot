"use client";
import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  useState,
  useEffect,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ShoppingBag, Plus, Trash2, ArrowRight, Clock } from "lucide-react";
import { toast } from "sonner";
import type { CartDisplayLine, CartLine } from "@/lib/workflow-types";
import type { FulfillmentMode } from "@/lib/types";
import { Button } from "./ui/button";
import AssetImage from "./asset-image";
import { etb } from "@/lib/utils";
import { MAX_CART_LINES } from "@/lib/cart-limits";
const KEY = "yeneloot-request-cart-v1",
  EVENT = "yeneloot-cart-change";
let volatile = "[]";
const subscribe = (fn: () => void) => {
  window.addEventListener(EVENT, fn);
  window.addEventListener("storage", fn);
  return () => {
    window.removeEventListener(EVENT, fn);
    window.removeEventListener("storage", fn);
  };
};
function snapshot() {
  try {
    return localStorage.getItem(KEY) ?? volatile;
  } catch {
    return volatile;
  }
}
function write(lines: CartDisplayLine[]) {
  volatile = JSON.stringify(lines);
  try {
    localStorage.setItem(KEY, volatile);
  } catch {}
  window.dispatchEvent(new Event(EVENT));
}
function readLines(): CartDisplayLine[] {
  try {
    const data = JSON.parse(snapshot());
    return Array.isArray(data) ? (data as CartDisplayLine[]) : [];
  } catch {
    return [];
  }
}
/**
 * Item Shop items leave with the daily shop refresh. Drops the given gift
 * lines from the saved cart and tells the customer why.
 */
function dropLeftShopItems(gone: CartLine[]) {
  if (!gone.length) return;
  const current = readLines(),
    removed = current.filter((l) => gone.some((g) => same(g, l)));
  if (!removed.length) return;
  write(current.filter((l) => !gone.some((g) => same(g, l))));
  toast.info(
    removed.length === 1
      ? `${removed[0].title} left the Item Shop, so we removed it from your cart.`
      : `${removed.length} items left the Item Shop, so we removed them from your cart.`,
  );
}
let lastShopCheck = { key: "", at: 0 };
type CartContextValue = {
  lines: CartDisplayLine[];
  add: (line: CartDisplayLine) => void;
  remove: (line: CartLine) => void;
  clear: () => void;
};
const CartContext = createContext<CartContextValue | null>(null);
const same = (a: CartLine, b: CartLine) =>
  a.type === b.type && a.productId === b.productId;
export function CartProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const raw = useSyncExternalStore(subscribe, snapshot, () => "[]"),
    lines = useMemo(() => {
      try {
        const data = JSON.parse(raw);
        return Array.isArray(data)
          ? (data
              .filter(
                (x) =>
                  x &&
                  ["GAME", "FORTNITE_GIFT", "VBUCKS_SERVICE"].includes(
                    x.type,
                  ) &&
                  typeof x.productId === "string" &&
                  typeof x.title === "string" &&
                  typeof x.image === "string" &&
                  typeof x.estimate === "number",
              )
              .slice(0, MAX_CART_LINES) as CartDisplayLine[])
          : [];
      } catch {
        return [];
      }
    }, [raw]);
  // On every visit, check the Item Shop lines against today's shop (cheap, and
  // the answer only changes when the shop refreshes, once a day).
  const giftKey = useMemo(
    () =>
      JSON.stringify(
        lines
          .filter((l) => l.type === "FORTNITE_GIFT")
          .map((l) => ({ type: l.type, productId: l.productId })),
      ),
    [lines],
  );
  useEffect(() => {
    if (giftKey === "[]") return;
    const now = Date.now();
    if (lastShopCheck.key === giftKey && now - lastShopCheck.at < 5 * 60_000)
      return;
    lastShopCheck = { key: giftKey, at: now };
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/cart/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lines: JSON.parse(giftKey) }),
          signal: controller.signal,
        });
        if (!response.ok) return;
        const data = (await response.json()) as { items?: Quoted[] };
        dropLeftShopItems(
          (data.items ?? [])
            .filter((i) => i.type === "FORTNITE_GIFT" && i.available === false)
            .map((i) => ({ type: i.type, productId: i.id })),
        );
      } catch {}
    })();
    return () => controller.abort();
  }, [giftKey]);
  return (
    <CartContext.Provider
      value={{
        lines,
        add: (line) => {
          if (lines.some((l) => same(l, line))) {
            toast.info("This item is already in your cart");
            return;
          }
          if (lines.length >= MAX_CART_LINES) {
            toast.error(`You can request up to ${MAX_CART_LINES} products at once`);
            return;
          }
          write([...lines, line]);
          toast.success("Added to cart", {
            action: { label: "View cart", onClick: () => router.push("/cart") },
          });
        },
        remove: (line) => write(lines.filter((l) => !same(l, line))),
        clear: () => write([]),
      }}
    >
      {children}
    </CartContext.Provider>
  );
}
export function useCart() {
  const c = useContext(CartContext);
  if (!c) throw new Error("Cart provider missing");
  return c;
}
export function CartLink() {
  const { lines } = useCart();
  return (
    <Link
      prefetch
      href="/cart"
      className="cart-link"
      aria-label={`Cart, ${lines.length} items`}
    >
      <ShoppingBag size={21} />
      <span className="cart-link-text">Cart</span>
      {lines.length > 0 && <span className="cart-count">{lines.length}</span>}
    </Link>
  );
}
export function AddToCart({
  product,
  compact = false,
}: {
  product: CartDisplayLine;
  compact?: boolean;
}) {
  const cart = useCart(),
    exists = cart.lines.some((l) => same(l, product));
  return exists ? (
    <Link prefetch={false}
      className={`button button-outline add-to-cart ${compact ? "compact" : ""}`}
      href="/cart"
    >
      <ShoppingBag size={16} />
      In cart
    </Link>
  ) : (
    <Button
      variant="outline"
      className={`add-to-cart ${compact ? "compact" : ""}`}
      onClick={() => cart.add(product)}
      aria-label={`Add ${product.title} to cart`}
    >
      <Plus size={16} />
      <span>Add to cart</span>
    </Button>
  );
}
type Quoted = {
  id: string;
  type: CartLine["type"];
  title: string;
  image: string;
  total: number;
  mode: FulfillmentMode;
  available: boolean;
  /** Item Shop gifts only: the item leaves within a day (its last day). */
  leavingToday?: boolean;
};
export function CartPage() {
  const cart = useCart();
  const [quote, setQuote] = useState<Quoted[]>([]);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const ids = JSON.stringify(
    cart.lines.map((line) => ({ type: line.type, productId: line.productId })),
  );

  useEffect(() => {
    if (ids === "[]") return;
    const controller = new AbortController();
    const task = async () => {
      setError("");
      try {
        const response = await fetch("/api/cart/quote", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lines: JSON.parse(ids) }),
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        setQuote(data.items);
        dropLeftShopItems(
          (data.items as Quoted[])
            .filter((i) => i.type === "FORTNITE_GIFT" && i.available === false)
            .map((i) => ({ type: i.type, productId: i.id })),
        );
      } catch (e) {
        if (!controller.signal.aborted)
          setError(e instanceof Error ? e.message : "Could not update prices");
      }
    };
    void task();
    return () => controller.abort();
  }, [ids, retry]);

  if (!cart.lines.length)
    return (
      <section className="empty-state cart-empty">
        <ShoppingBag size={48} />
        <span className="eyebrow">YOUR CART</span>
        <h1>Your cart is waiting.</h1>
        <p>Explore games, Fortnite gifts, and V-Bucks packages to get started.</p>
        <Link prefetch={false} className="button button-primary" href="/games">
          Explore games <ArrowRight size={18} />
        </Link>
        <Link prefetch={false} href="/fortnite" className="text-link">
          Browse the Item Shop
        </Link>
      </section>
    );

  return (
    <>
      <div className="route-heading compact">
        <span className="eyebrow">YOUR ITEMS</span>
        <h1>Your cart</h1>
      </div>
      <div className="cart-list">
        <section className="cart-items panel" aria-label="Cart items">
          {cart.lines.map((line) => {
            const current = quote.find(
              (item) => item.id === line.productId && item.type === line.type,
            );
            return (
              <article className="cart-item" key={`${line.type}:${line.productId}`}>
                <div className="cart-item-art">
                  {line.image ? (
                    <AssetImage src={line.image} alt={line.title} fill sizes="56px" />
                  ) : (
                    <ShoppingBag />
                  )}
                </div>
                <div className="cart-item-details">
                  <span className="eyebrow">{line.type.replaceAll("_", " ")}</span>
                  <h2>{current?.title ?? line.title}</h2>
                  <strong>{etb(current?.total ?? line.estimate)}</strong>
                  {current?.available === false && (
                    <small className="field-error">Currently unavailable</small>
                  )}
                  {current?.leavingToday && (
                    <small className="cart-leaving" role="status">
                      <Clock size={13} aria-hidden="true" /> Leaving today
                    </small>
                  )}
                  {current?.mode && (
                    <small>
                      {current.mode === "EPIC_GIFT"
                        ? "Epic gift · friendship may be required"
                        : "Manual delivery"}
                    </small>
                  )}
                </div>
                <div className="cart-item-actions">
                  <Button
                    variant="ghost"
                    aria-label={`Remove ${line.title} from cart`}
                    title="Remove item"
                    onClick={() => cart.remove(line)}
                  >
                    <Trash2 size={17} />
                  </Button>
                  {current?.available === false ? (
                    <span className="button button-outline cart-unavailable" aria-disabled="true">
                      Unavailable
                    </span>
                  ) : (
                    <Link
                      prefetch={false}
                      className="button button-primary"
                      href={line.type === "VBUCKS_SERVICE"
                        ? `/fortnite/vbucks/${encodeURIComponent(line.productId)}`
                        : `/checkout/${line.type}/${encodeURIComponent(line.productId)}`}
                      aria-label={`Buy ${line.title} now`}
                    >
                      Buy now <ArrowRight size={16} />
                    </Link>
                  )}
                </div>
              </article>
            );
          })}
        </section>
        {error && (
          <div className="error-notice" role="alert">
            {error}
            <Button variant="outline" onClick={() => setRetry((value) => value + 1)}>
              Refresh prices
            </Button>
          </div>
        )}
      </div>
    </>
  );
}
