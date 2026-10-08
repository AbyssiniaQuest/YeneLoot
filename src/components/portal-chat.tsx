"use client";

import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createBrowserClient } from "@supabase/ssr";
import type { ConversationView } from "@/server/portal-view";
import { label } from "@/lib/utils";
import {
  Check,
  CheckCheck,
  CheckCircle2,
  Clock,
  Send,
  MessageSquare,
  Search,
  X,
  Paperclip,
  Smile,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  FileText,
  Download,
  AlertCircle,
  Package,
} from "lucide-react";
import { Button } from "./ui/button";
import { CopyButton } from "./copyable-value";
import { portalPost } from "./portal-account";
import { toast } from "sonner";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";

type Delivery = NonNullable<ConversationView["messages"][number]["delivery"]>;
type MessageItem = ConversationView["messages"][number] & {
  status?: "sending" | "sent" | "failed";
  clientMessageId?: string;
};

function formatBytes(bytes?: number): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatMessageDate(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return "Today";
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatSidebarTime(iso: string): string {
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  }
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function getStatusBadge(status?: string, paymentStatus?: string, fulfillmentStatus?: string) {
  if (status === "COMPLETED" || fulfillmentStatus === "DELIVERED") {
    return { label: "Completed", className: "pill-completed" };
  }
  if (paymentStatus === "VERIFIED") {
    return { label: "In Progress", className: "pill-progress" };
  }
  if (
    paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN" ||
    paymentStatus === "MANUAL_REVIEW"
  ) {
    return { label: "Awaiting Admin", className: "pill-review" };
  }
  if (paymentStatus === "PENDING") {
    return { label: "Awaiting Payment", className: "pill-pending" };
  }
  return { label: label(status || "ACTIVE"), className: "pill-default" };
}

function ModerateMessage({
  conversationId,
  messageId,
  refresh,
}: {
  conversationId: string;
  messageId: string;
  refresh: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  return (
    <details className="portal-moderation">
      <summary>Moderate message</summary>
      <form
        className="form-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await portalPost("/api/admin/portal", {
              action: "redact",
              conversationId,
              messageId,
              reason: new FormData(e.currentTarget).get("reason"),
            });
            refresh();
          } catch (e) {
            setError(e instanceof Error ? e.message : "Could not redact");
          } finally {
            setBusy(false);
          }
        }}
      >
        <label>
          Internal reason
          <input name="reason" required maxLength={500} />
        </label>
        <small>
          Hide the content and attachments from the customer. The message and
          moderation audit remain saved.
        </small>
        <Button type="submit" variant="outline" loading={busy} disabled={busy}>
          Redact content
        </Button>
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
  );
}


/** Product avatar with a lettered fallback so a missing or broken image never shows raw alt text. */
function ProductThumb({
  src,
  title,
  imgClassName,
  fallbackClassName,
}: {
  src?: string | null;
  title: string;
  imgClassName: string;
  fallbackClassName: string;
}) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (!src || failedSrc === src) {
    return (
      <div className={fallbackClassName} aria-hidden="true">
        {(title || "?").slice(0, 1).toUpperCase()}
      </div>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      className={imgClassName}
      ref={(el) => {
        // Covers images that failed before React attached onError (server-rendered markup).
        if (el && el.complete && el.naturalWidth === 0) setFailedSrc(src);
      }}
      onError={() => setFailedSrc(src)}
    />
  );
}

function DeliveryCard({
  delivery,
  conversationId,
  staff,
  refresh,
  onImageClick,
}: {
  delivery: Delivery;
  conversationId: string;
  staff: boolean;
  refresh: () => void;
  onImageClick?: (url: string, filename: string) => void;
}) {
  const [code, setCode] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function action(action: string) {
    setBusy(true);
    setError("");
    try {
      const data = await portalPost(
        `/api/conversations/${conversationId}/deliveries/${delivery.id}${staff ? "?staff=1" : ""}`,
        { action },
      );
      if (data.code) setCode(data.code);
      refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not open delivery");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="portal-delivery telegram-delivery-box">
      <div className="telegram-delivery-header">
        <Package size={16} className="telegram-delivery-icon" />
        <span className="eyebrow">ORDER FULFILLMENT & DELIVERY</span>
      </div>
      <h3>{delivery.title}</h3>
      {delivery.imageUrl && (
        <button
          type="button"
          className="telegram-lightbox-trigger"
          onClick={() => onImageClick?.(delivery.imageUrl!, "delivery-proof.png")}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            className="portal-chat-image"
            src={delivery.imageUrl}
            alt="Delivery reference image"
          />
        </button>
      )}
      <p className="preserve-lines">{delivery.instructions}</p>
      {delivery.hasCode &&
        (code ? (
          <div className="portal-code">
            <code>{code}</code>
            <CopyButton value={code} label="delivery code" />
            <Button variant="outline" size="sm" onClick={() => setCode("")}>
              Hide
            </Button>
          </div>
        ) : (
          <Button
            variant="outline"
            size="sm"
            loading={busy} disabled={busy}
            onClick={() => void action("reveal")}
          >
            Reveal delivery code
          </Button>
        ))}
      {delivery.acknowledgedAt ? (
        <small className="telegram-ack-text">Receipt acknowledged ✓</small>
      ) : (
        !staff && (
          <Button size="sm" loading={busy} disabled={busy} onClick={() => void action("acknowledge")}>
            I received this delivery
          </Button>
        )
      )}
      {error && <p role="alert" className="error-notice">{error}</p>}
    </section>
  );
}

export function PortalChat({
  initial,
  hideSidebar = false,
}: {
  initial: ConversationView;
  hideSidebar?: boolean;
}) {
  return (
    <PortalChatSession
      key={initial.conversation.id + ":" + initial.conversation.assignedStaffId}
      initial={initial}
      hideSidebar={hideSidebar}
    />
  );
}

const QUICK_EMOJIS = ["👍", "🎮", "🔥", "🎉", "⚡", "❤️", "🛡️", "💎", "🚀", "😀"];

function PortalChatSession({
  initial,
  hideSidebar = false,
}: {
  initial: ConversationView;
  hideSidebar?: boolean;
}) {
  const router = useRouter();
  const [data, setData] = useState(initial),
    [older, setOlder] = useState<ConversationView["messages"]>([]),
    [hasOlder, setHasOlder] = useState(initial.hasMore),
    [body, setBody] = useState(""),
    [file, setFile] = useState<File | null>(null),
    [preview, setPreview] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [closeError, setCloseError] = useState(""),
    [connection, setConnection] = useState(""),
    [closeDialogOpen, setCloseDialogOpen] = useState(false),
    [closeBusy, setCloseBusy] = useState(false),
    [mobileView, setMobileView] = useState<"chat" | "sidebar">("chat"),
    [sidebarSearch, setSidebarSearch] = useState(""),
    [chatSearchOpen, setChatSearchOpen] = useState(false),
    [chatSearchQuery, setChatSearchQuery] = useState(""),
    [pinnedOpen, setPinnedOpen] = useState(false),
    [showEmojiPicker, setShowEmojiPicker] = useState(false),
    [typingUser, setTypingUser] = useState<string | null>(null),
    [optimisticMessages, setOptimisticMessages] = useState<MessageItem[]>([]),
    [lightboxImage, setLightboxImage] = useState<{
      url: string;
      filename: string;
      sizeBytes?: number;
    } | null>(null);

  useEffect(() => {
    setData(initial);
  }, [initial]);

  const key = useRef(crypto.randomUUID()),
    fileInput = useRef<HTMLInputElement>(null),
    history = useRef<HTMLDivElement>(null),
    textareaRef = useRef<HTMLTextAreaElement>(null),
    atBottom = useRef(true),
    lastRead = useRef(""),
    refreshing = useRef(false),
    lastTypingEmit = useRef(0),
    typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    channelRef = useRef<ReturnType<ReturnType<typeof createBrowserClient>["channel"]> | null>(null);

  const staff = initial.actor.kind === "ADMIN",
    id = initial.conversation.id,
    endpoint = `/api/conversations/${id}`,
    suffix = staff ? "?staff=1" : "";

  const refresh = useCallback(async () => {
    if (refreshing.current || document.hidden) return;
    refreshing.current = true;
    try {
      const r = await fetch(endpoint + suffix, { cache: "no-store" });
      if (!r.ok)
        throw new Error(
          "Conversation could not refresh. Please check your connection or sign in again.",
        );
      const next: ConversationView = await r.json();
      setData(next);
      setConnection("");
      if (!document.hidden && lastRead.current !== next.latestAt) {
        await portalPost(endpoint + suffix, { through: next.latestAt });
        lastRead.current = next.latestAt;
      }
    } catch (e) {
      setConnection(e instanceof Error ? e.message : "Reconnecting…");
    } finally {
      refreshing.current = false;
    }
  }, [endpoint, suffix]);

  const handleCloseChat = async () => {
    setCloseBusy(true);
    setCloseError("");
    setError("");
    try {
      await portalPost("/api/admin/portal", {
        action: "close",
        conversationId: id,
        markDelivered: true,
      });
      setCloseDialogOpen(false);
      await refresh();
      router.refresh();
      toast.success("Order marked delivered and chat closed");
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Could not close conversation";
      setCloseError(msg);
      setError(msg);
      toast.error(msg);
    } finally {
      setCloseBusy(false);
    }
  };

  // Keyboard escape listener for lightbox and search
  // The message box grows with what is typed (up to ~6 lines) and shrinks after sending.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [body]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxImage(null);
        setShowEmojiPicker(false);
        setChatSearchOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Supabase Realtime Channel: postgres changes + broadcast typing
  useEffect(() => {
    let realtimeReady = false,
      lastFallback = Date.now();
    const initialRefresh = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => {
      if (
        !document.hidden &&
        (!realtimeReady || Date.now() - lastFallback >= 60000)
      ) {
        lastFallback = Date.now();
        void refresh();
      }
    }, 10000);

    const visible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("focus", visible);

    let stop: (() => void) | undefined;
    if (
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
    ) {
      const client = createBrowserClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
      );
      // New messages arrive through the row subscription (protected by the
      // table's own RLS) and the polling fallback above. This channel carries
      // no broadcasts, so it works whether or not the private channel below
      // can be joined.
      const rows = client
        .channel(`order-rows-${id}`)
        .on(
          "postgres_changes",
          {
            event: "*",
            schema: "public",
            table: "chat_messages",
          },
          (payload) => {
            const row = payload.new as { data?: { conversationId?: string } };
            if (row.data?.conversationId === id) void refresh();
          },
        )
        .subscribe((status) => {
          realtimeReady = status === "SUBSCRIBED";
        });

      // Typing and "new message" pings use a PRIVATE broadcast channel: the
      // database only lets this conversation's customer and staff join or
      // send (see the realtime.messages policies in the migration), so
      // knowing a conversation id and the public key is not enough to spoof
      // events. If it cannot be joined (policies not applied yet, network),
      // typing indicators are simply absent and nothing else changes.
      let cancelled = false;
      let broadcast: ReturnType<typeof client.channel> | null = null;
      void (async () => {
        try {
          await client.realtime.setAuth();
        } catch {
          /* subscribe below fails closed if there is no session */
        }
        if (cancelled) return;
        broadcast = client
          .channel(`order-chat-${id}`, { config: { private: true } })
          .on("broadcast", { event: "new_message" }, ({ payload }) => {
            if (payload && payload.conversationId === id) {
              void refresh();
            }
          })
          .on("broadcast", { event: "typing" }, ({ payload }) => {
            if (payload && payload.userId !== data.actor.id) {
              setTypingUser(payload.userName || "Support");
              if (typingTimer.current) clearTimeout(typingTimer.current);
              typingTimer.current = setTimeout(() => {
                setTypingUser(null);
              }, 3000);
            }
          })
          .subscribe((status) => {
            if (cancelled) return;
            channelRef.current = status === "SUBSCRIBED" ? broadcast : null;
          });
      })();

      stop = () => {
        cancelled = true;
        void client.removeChannel(rows);
        if (broadcast) void client.removeChannel(broadcast);
        channelRef.current = null;
      };
    }

    return () => {
      clearTimeout(initialRefresh);
      clearInterval(timer);
      if (typingTimer.current) clearTimeout(typingTimer.current);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("focus", visible);
      stop?.();
    };
  }, [id, refresh, data.actor.id]);

  useEffect(() => {
    return () => {
      if (preview) URL.revokeObjectURL(preview);
    };
  }, [preview]);

  useEffect(() => {
    if (atBottom.current && history.current) {
      history.current.scrollTop = history.current.scrollHeight;
    }
  }, [data.messages.length, optimisticMessages.length]);

  const emitTyping = useCallback(() => {
    if (!channelRef.current || Date.now() - lastTypingEmit.current < 2500) return;
    lastTypingEmit.current = Date.now();
    const actorName = staff
      ? data.assignedStaffName || "YeneLoot Support"
      : data.customer.displayName || data.customer.username || "Customer";
    void channelRef.current.send({
      type: "broadcast",
      event: "typing",
      payload: { userId: data.actor.id, userName: actorName },
    });
  }, [staff, data.assignedStaffName, data.customer, data.actor.id]);

  // Combine loaded older messages, current messages, and optimistic in-flight messages
  const messages: MessageItem[] = useMemo(() => {
    const base = [
      ...older.filter((m) => !data.messages.some((n) => n.id === m.id)),
      ...data.messages,
    ];
    // Remove optimistic messages once confirmed in base
    const pending = optimisticMessages.filter(
      (opt) => !base.some((m) => m.clientMessageId === opt.clientMessageId),
    );
    return [...base, ...pending];
  }, [older, data.messages, optimisticMessages]);

  // Filter messages if search query active
  const filteredMessages = useMemo(() => {
    if (!chatSearchQuery.trim()) return messages;
    const q = chatSearchQuery.toLowerCase();
    return messages.filter(
      (m) =>
        m.body.toLowerCase().includes(q) ||
        m.senderName.toLowerCase().includes(q) ||
        m.attachments.some((a) => a.filename.toLowerCase().includes(q)),
    );
  }, [messages, chatSearchQuery]);

  // Sidebar list filtered by search
  const filteredSidebar = useMemo(() => {
    const list = data.sidebarChats || [];
    if (!sidebarSearch.trim()) return list;
    const q = sidebarSearch.toLowerCase();
    return list.filter(
      (item) =>
        item.orderNumber.toLowerCase().includes(q) ||
        (item.customerUsername ?? "").toLowerCase().includes(q) ||
        item.productTitle.toLowerCase().includes(q) ||
        item.lastMessageText.toLowerCase().includes(q),
    );
  }, [data.sidebarChats, sidebarSearch]);

  // Find latest delivery for pinned banner
  const pinnedDelivery = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].delivery) return messages[i].delivery;
    }
    return null;
  }, [messages]);

  const assignedElsewhere =
    staff &&
    data.conversation.assignedStaffId &&
    data.conversation.assignedStaffId !== data.actor.id;

  const currentStatus = getStatusBadge(
    data.order?.status || data.conversation.status,
    data.order?.paymentStatus,
    data.order?.fulfillmentStatus,
  );

  const handleSendMessage = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy || (!body.trim() && !file)) return;
    const messageBody = body.trim();
    const currentFile = file;
    const currentPreview = preview;
    const clientMessageId = key.current;

    // 1. Optimistic message insertion
    const optimisticMsg: MessageItem = {
      id: `opt-${clientMessageId}`,
      conversationId: id,
      clientMessageId,
      senderType: staff ? "ADMIN" : "CUSTOMER",
      senderUserId: data.actor.id,
      senderName: staff
        ? data.assignedStaffName || "YeneLoot"
        : data.customer.displayName || data.customer.username || "You",
      body: messageBody,
      createdAt: new Date().toISOString(),
      isSystemMessage: false,
      isRead: false,
      status: "sending",
      messageType: "TEXT",
      editedAt: null,
      replyToMessageId: null,
      redactedBy: null,
      redactionReason: null,
      attachments: currentFile
        ? [
            {
              id: `temp-${clientMessageId}`,
              filename: currentFile.name,
              sizeBytes: currentFile.size,
              url: currentPreview,
            },
          ]
        : [],
      delivery: null,
      redactedAt: null,
    };

    setOptimisticMessages((prev) => [...prev, optimisticMsg]);
    setBody("");
    setFile(null);
    setPreview("");
    if (fileInput.current) fileInput.current.value = "";
    key.current = crypto.randomUUID();
    atBottom.current = true;
    setBusy(true);
    setError("");

    const form = new FormData();
    form.set("body", messageBody);
    form.set("clientMessageId", clientMessageId);
    if (currentFile) form.set("image", currentFile);

    try {
      const r = await fetch(`${endpoint}/messages${suffix}`, {
        method: "POST",
        body: form,
      });
      const result = await r.json();
      if (!r.ok) throw new Error(result.error || "Message failed to send");
      void channelRef.current?.send({
        type: "broadcast",
        event: "new_message",
        payload: {
          conversationId: id,
          senderId: data.actor.id,
          messageId: result.id,
        },
      });
      await refresh();
      if (staff) router.refresh();
      // Remove optimistic message once refreshed
      setOptimisticMessages((prev) =>
        prev.filter((m) => m.clientMessageId !== clientMessageId),
      );
    } catch (e) {
      setError(
        e instanceof Error
          ? e.message
          : "Message failed. Retry to send the same message.",
      );
      setOptimisticMessages((prev) =>
        prev.map((m) =>
          m.clientMessageId === clientMessageId ? { ...m, status: "failed" } : m,
        ),
      );
    } finally {
      setBusy(false);
    }
  };

  // On phones an open conversation takes over the screen: the account heading
  // and tabs hide (CSS keys off this flag) so the composer is always on screen.
  useEffect(() => {
    if (hideSidebar || mobileView !== "chat") return;
    const root = document.documentElement;
    root.setAttribute("data-chat-focus", "");
    return () => root.removeAttribute("data-chat-focus");
  }, [hideSidebar, mobileView]);

  return (
    <div
      className={`telegram-chat-layout mobile-${mobileView} ${
        hideSidebar ? "layout-embedded" : ""
      }`}
    >
      {/* ====================================================================
          1. LEFT SIDEBAR (Order History & Active Chats)
          ==================================================================== */}
      {!hideSidebar && (
        <aside className="telegram-chat-sidebar">
          <div className="telegram-sidebar-header">
            <div className="telegram-sidebar-title-row">
              <h3>{staff ? "Conversations" : "Your Orders"}</h3>
              <span className="telegram-sidebar-count">
                {data.sidebarChats?.length || 0}
              </span>
            </div>
            <div className="telegram-sidebar-search">
              <Search size={14} className="telegram-search-icon" />
              <input
                type="text"
                value={sidebarSearch}
                onChange={(e) => setSidebarSearch(e.target.value)}
                placeholder="Search orders or products…"
                aria-label="Filter orders"
              />
              {sidebarSearch && (
                <button
                  type="button"
                  className="telegram-clear-btn"
                  onClick={() => setSidebarSearch("")}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          <div className="telegram-sidebar-list" role="list">
            {filteredSidebar.map((item) => {
              const badge = getStatusBadge(
                item.status,
                item.paymentStatus || undefined,
                item.fulfillmentStatus || undefined,
              );
              return (
                <div
                  key={item.conversationId}
                  role="listitem"
                  className={`telegram-sidebar-item ${item.isActive ? "active" : ""}`}
                  onClick={() => {
                    setMobileView("chat");
                    if (!item.isActive) router.push(item.href);
                  }}
                >
                  <div className="telegram-item-avatar">
                    <ProductThumb
                      src={item.productImage}
                      title={item.productTitle}
                      imgClassName="telegram-thumb-img"
                      fallbackClassName="telegram-thumb-fallback"
                    />
                  </div>
                  <div className="telegram-item-content">
                    <div className="telegram-item-top">
                      {staff && item.customerUsername ? (
                        <span className="telegram-item-ref telegram-item-user">
                          <strong>{item.customerUsername}</strong>
                          <small>{item.orderNumber}</small>
                        </span>
                      ) : (
                        <span className="telegram-item-ref">{item.orderNumber}</span>
                      )}
                      <time className="telegram-item-time">
                        {formatSidebarTime(item.lastMessageAt)}
                      </time>
                    </div>
                    <div className="telegram-item-title">{item.productTitle}</div>
                    <div className="telegram-item-bottom">
                      <p className="telegram-item-snippet">{item.lastMessageText}</p>
                      <div className="telegram-item-meta">
                        <span className={`telegram-status-dot ${badge.className}`} />
                        {item.unread > 0 && (
                          <span className="telegram-unread-pill">{item.unread}</span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
            {filteredSidebar.length === 0 && (
              <div className="telegram-sidebar-empty">
                <p>No matching conversations found.</p>
              </div>
            )}
          </div>
        </aside>
      )}

      {/* ====================================================================
          2. RIGHT COLUMN (Active Conversation Room)
          ==================================================================== */}
      <section className="telegram-chat-main">
        {/* Chat Header */}
        <header className="telegram-main-header">
          <div className="telegram-header-left">
            {!hideSidebar && (
              <button
                type="button"
                className="telegram-mobile-back"
                onClick={() => setMobileView("sidebar")}
                aria-label="Back to orders list"
              >
                <ArrowLeft size={18} />
                <span>Orders</span>
              </button>
            )}

            <div className="telegram-header-avatar">
              <ProductThumb
                src={data.order?.productImage}
                title={data.order?.productTitle || data.conversation.topic}
                imgClassName="telegram-header-thumb"
                fallbackClassName="telegram-header-fallback"
              />
            </div>

            <div className="telegram-header-info">
              <div className="telegram-header-title-row">
                {data.order ? (
                  <Link
                    href={
                      staff
                        ? `/admin/orders/${data.order.id}`
                        : `/account/orders/${data.order.id}`
                    }
                    className="telegram-order-link"
                  >
                    <strong>{data.order.orderNumber}</strong>
                  </Link>
                ) : (
                  <strong>Support Chat</strong>
                )}
                <span className="telegram-title-sep">·</span>
                <span className="telegram-header-product">
                  {data.order?.productTitle || data.conversation.topic}
                </span>
              </div>
              <div className="telegram-header-sub">
                <span className="telegram-presence">
                  <span className="telegram-online-dot" />
                  {staff
                    ? `Customer: ${data.customer.displayName || data.customer.username}`
                    : `${data.assignedStaffName || "Store Support"} (Online)`}
                </span>
                {!staff && data.customer.displayName && (
                  <span className="telegram-user-self">
                    · You: {data.customer.displayName}
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="telegram-header-actions">
            <span className={`telegram-status-pill ${currentStatus.className}`}>
              {currentStatus.label}
            </span>

            <button
              type="button"
              className={`telegram-icon-action ${chatSearchOpen ? "active" : ""}`}
              onClick={() => {
                setChatSearchOpen(!chatSearchOpen);
                if (chatSearchOpen) setChatSearchQuery("");
              }}
              title="Search in conversation"
              aria-label="Search conversation messages"
            >
              <Search size={16} />
            </button>

            {staff && data.conversation.status !== "CLOSED" && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="portal-chat-close-btn"
                onClick={() => setCloseDialogOpen(true)}
                disabled={closeBusy}
              >
                <CheckCircle2 size={14} />
                <span className="desktop-only">Mark Delivered & Close</span>
              </Button>
            )}
          </div>
        </header>

        {/* In-Chat Search Bar */}
        {chatSearchOpen && (
          <div className="telegram-inchat-search">
            <Search size={14} className="telegram-search-icon" />
            <input
              type="text"
              autoFocus
              value={chatSearchQuery}
              onChange={(e) => setChatSearchQuery(e.target.value)}
              placeholder="Search messages in this chat…"
            />
            {chatSearchQuery && (
              <button
                type="button"
                className="telegram-clear-btn"
                onClick={() => setChatSearchQuery("")}
              >
                <X size={12} />
              </button>
            )}
          </div>
        )}

        {/* Pinned Delivery / Fulfillment Banner */}
        {pinnedDelivery && (
          <div className="telegram-pinned-banner">
            <div
              className="telegram-pinned-header"
              onClick={() => setPinnedOpen(!pinnedOpen)}
            >
              <div className="telegram-pinned-title">
                <Package size={15} className="telegram-pinned-icon" />
                <strong>Order Delivery & Redemption Code Available</strong>
              </div>
              <button type="button" className="telegram-pinned-toggle">
                {pinnedOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
            </div>
            {pinnedOpen && (
              <div className="telegram-pinned-content">
                <DeliveryCard
                  delivery={pinnedDelivery}
                  conversationId={id}
                  staff={staff}
                  refresh={() => void refresh()}
                  onImageClick={(url, filename) =>
                    setLightboxImage({ url, filename })
                  }
                />
              </div>
            )}
          </div>
        )}

        {/* Connection Notice */}
        {connection && (
          <p role="status" className="notice telegram-connection-notice">
            {connection}
          </p>
        )}

        {/* Pending Payment Alert Banner */}
        {!staff &&
          data.order &&
          !["VERIFIED", "REFUNDED"].includes(data.order.paymentStatus) &&
          !["CANCELLED", "FAILED", "COMPLETED"].includes(data.order.status) && (
            <div className="telegram-payment-banner">
              <div className="telegram-payment-banner-content">
                <AlertCircle size={18} className="telegram-payment-banner-icon" />
                <div className="telegram-payment-banner-text">
                  <strong>
                    {data.order.paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN" ||
                    data.order.paymentStatus === "MANUAL_REVIEW"
                      ? "Payment Received — Verifying Transfer"
                      : "Awaiting Payment"}
                  </strong>
                  <span>
                    {data.order.paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN" ||
                    data.order.paymentStatus === "MANUAL_REVIEW"
                      ? "Your transfer is being confirmed. Support and delivery will activate momentarily."
                      : "Complete your transfer with the bank details to unlock instant fulfillment."}
                  </span>
                </div>
              </div>
              <Link
                href={`/account/orders/${data.order.id}/payment`}
                className="telegram-payment-banner-btn"
              >
                {data.order.paymentStatus === "AUTO_VERIFIED_AWAITING_ADMIN" ||
                data.order.paymentStatus === "MANUAL_REVIEW"
                  ? "View Payment Details"
                  : "Pay Now"}
              </Link>
            </div>
          )}

        {/* Order Completed & Delivered Top Banner */}
        {data.order?.status === "COMPLETED" && (
          <div className="telegram-completed-banner">
            <div className="telegram-completed-banner-content">
              <CheckCircle2 size={18} className="telegram-completed-banner-icon" />
              <div className="telegram-completed-banner-text">
                <strong>Order Completed & Delivered</strong>
                <span>
                  Your item has been delivered. You can continue chatting with our team here anytime.
                </span>
              </div>
            </div>
            {data.supportTelegramUsername && (
              <a
                href={
                  data.supportTelegramUsername.startsWith("http")
                    ? data.supportTelegramUsername
                    : `https://t.me/${data.supportTelegramUsername.replace(/^@/, "")}`
                }
                target="_blank"
                rel="noopener noreferrer"
                className="telegram-support-pill-btn"
              >
                <Send size={13} />
                <span>Telegram Support (@{data.supportTelegramUsername.replace(/^@/, "")})</span>
              </a>
            )}
          </div>
        )}

        {/* Message Stream */}
        <div
          className="portal-chat-history telegram-stream"
          ref={history}
          role="log"
          aria-label="Conversation messages"
          aria-live="polite"
          onScroll={() => {
            const el = history.current;
            if (el) {
              atBottom.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 100;
            }
          }}
        >
          {hasOlder && (
            <div className="telegram-load-earlier">
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  try {
                    const before = older[0]?.id || data.oldestId;
                    const r = await fetch(
                      `${endpoint}${suffix || "?"}${suffix ? "&" : ""}before=${before}`,
                      { cache: "no-store" },
                    );
                    if (!r.ok) throw new Error("Could not load earlier messages");
                    const page: ConversationView = await r.json();
                    setOlder((current) => [...page.messages, ...current]);
                    setHasOlder(page.hasMore);
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Could not load");
                  }
                }}
              >
                Load earlier messages
              </Button>
            </div>
          )}

          {filteredMessages.map((m, index) => {
            const prevMsg = filteredMessages[index - 1];
            const showDateDivider =
              !prevMsg ||
              formatMessageDate(prevMsg.createdAt) !==
                formatMessageDate(m.createdAt);
            const isMine = m.senderUserId === data.actor.id;
            const isOptimistic = m.status === "sending";
            const isFailed = m.status === "failed";

            return (
              <div key={m.id} className="telegram-message-wrapper">
                {showDateDivider && (
                  <div className="telegram-date-divider">
                    <span className="telegram-date-pill">
                      {formatMessageDate(m.createdAt)}
                    </span>
                  </div>
                )}

                {m.isSystemMessage ? (
                  /* Centered System Notification Block */
                  <div className="telegram-system-block">
                    <span className="telegram-system-pill">
                      {m.body}
                      <time className="telegram-system-time">
                        {formatMessageTime(m.createdAt)}
                      </time>
                    </span>
                  </div>
                ) : (
                  /* Standard Chat Bubble (Left for staff/other, Right for customer/mine) */
                  <article
                    className={`telegram-bubble-row ${isMine ? "row-mine" : "row-other"}`}
                  >
                    {!isMine && (
                      <div className="telegram-bubble-avatar other-avatar">
                        {m.senderName.slice(0, 1).toUpperCase()}
                      </div>
                    )}

                    <div className="telegram-bubble-box">
                      {!isMine && (
                        <span className="telegram-bubble-sender">
                          {m.senderName}
                        </span>
                      )}

                      <p className="preserve-lines telegram-bubble-text">
                        {m.body}
                      </p>

                      {/* Attachments with thumbnail & file size indicator */}
                      {m.attachments.map((a) => (
                        <div
                          key={a.id}
                          className="telegram-attachment-chip"
                          onClick={() =>
                            setLightboxImage({
                              url: a.url,
                              filename: a.filename,
                              sizeBytes: a.sizeBytes,
                            })
                          }
                          title={`Click to preview ${a.filename}`}
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={a.url}
                            alt={a.filename}
                            className="telegram-thumb-inline"
                            loading="lazy"
                          />
                          <div className="telegram-attach-info">
                            <span className="telegram-attach-name">
                              {a.filename}
                            </span>
                            {a.sizeBytes ? (
                              <span className="telegram-attach-size">
                                ({formatBytes(a.sizeBytes)})
                              </span>
                            ) : null}
                          </div>
                        </div>
                      ))}

                      {/* Inline Delivery Card */}
                      {m.delivery && (
                        <DeliveryCard
                          delivery={m.delivery}
                          conversationId={id}
                          staff={staff}
                          refresh={() => void refresh()}
                          onImageClick={(url, filename) =>
                            setLightboxImage({ url, filename })
                          }
                        />
                      )}

                      {/* Bubble Timestamp and Status Checks */}
                      <div className="telegram-bubble-footer">
                        <time dateTime={m.createdAt}>
                          {formatMessageTime(m.createdAt)}
                        </time>
                        {isMine && (
                          <span className="telegram-receipts">
                            {isOptimistic ? (
                              <span title="Sending…">
                                <Clock
                                  size={12}
                                  className="telegram-check telegram-check-pending"
                                />
                              </span>
                            ) : isFailed ? (
                              <span title="Message failed to send">
                                <AlertCircle
                                  size={12}
                                  className="telegram-check telegram-check-failed"
                                />
                              </span>
                            ) : m.isRead ? (
                              <span title="Read">
                                <CheckCheck
                                  size={14}
                                  className="telegram-check telegram-check-read"
                                />
                              </span>
                            ) : (
                              <span title="Delivered">
                                <Check
                                  size={14}
                                  className="telegram-check"
                                />
                              </span>
                            )}
                          </span>
                        )}
                      </div>

                      {/* Staff Moderation tool */}
                      {data.canModerate && !m.isSystemMessage && !m.redactedAt && (
                        <ModerateMessage
                          conversationId={id}
                          messageId={m.id}
                          refresh={() => void refresh()}
                        />
                      )}
                    </div>

                    {isMine && (
                      <div className="telegram-bubble-avatar mine-avatar">
                        {(data.customer.displayName || data.customer.username)
                          .slice(0, 1)
                          .toUpperCase()}
                      </div>
                    )}
                  </article>
                )}
              </div>
            );
          })}

          {/* Live Typing Indicator */}
          {typingUser && (
            <div className="telegram-typing-indicator" aria-live="polite">
              <span className="telegram-typing-name">{typingUser}</span>
              <span>is typing</span>
              <span className="telegram-typing-dots">
                <span className="dot" />
                <span className="dot" />
                <span className="dot" />
              </span>
            </div>
          )}
        </div>

        {/* Input Bar / Composer */}
        {data.canWrite && !assignedElsewhere ? (
          <footer className="telegram-input-container">
            {/* Attachment Preview Chip */}
            {preview && (
              <div className="telegram-composer-preview">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={preview} alt="Attachment preview" />
                <span className="telegram-preview-name">{file?.name}</span>
                <button
                  type="button"
                  className="telegram-preview-remove"
                  onClick={() => {
                    setFile(null);
                    setPreview("");
                    if (fileInput.current) fileInput.current.value = "";
                  }}
                  title="Remove attachment"
                >
                  <X size={14} />
                </button>
              </div>
            )}

            {/* Emoji Quick Popover */}
            {showEmojiPicker && (
              <div className="telegram-emoji-popover">
                <div className="telegram-emoji-grid">
                  {QUICK_EMOJIS.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      className="telegram-emoji-btn"
                      onClick={() => {
                        setBody((prev) => prev + emoji);
                        setShowEmojiPicker(false);
                        textareaRef.current?.focus();
                      }}
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {staff && (
              <div className="quick-replies" role="group" aria-label="Quick replies">
                {[
                  {
                    label: "Payment received",
                    text: "Payment received ✅ Thank you! I'm preparing your order now.",
                  },
                  {
                    label: "Add this Epic account as a friend",
                    text: data.botName
                      ? `Please send a friend request to our Epic account "${data.botName}" and tell me once it's sent.`
                      : "Please send a friend request to our Epic account. I'll share its name in a moment.",
                  },
                  {
                    label: "Delivered",
                    text: "Your order has been delivered ✅ Please check your account and tell me if anything is missing. Thank you!",
                  },
                ].map((reply) => (
                  <button
                    key={reply.label}
                    type="button"
                    className="quick-reply-chip"
                    disabled={busy}
                    onClick={() => {
                      // Fills the box so the text can be edited before sending.
                      setBody((prev) => (prev.trim() ? `${prev.trimEnd()}\n${reply.text}` : reply.text));
                      textareaRef.current?.focus();
                    }}
                  >
                    {reply.label}
                  </button>
                ))}
              </div>
            )}

            <form
              className="telegram-input-bar"
              onSubmit={handleSendMessage}
            >
              <label className="telegram-attach-btn" title="Attach image (up to 5MB)">
                <Paperclip size={18} />
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={busy}
                  className="sr-only"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f && f.size > 5 * 1024 * 1024) {
                      setError("Choose an image smaller than 5 MB");
                      e.target.value = "";
                      return;
                    }
                    setFile(f || null);
                    setPreview(f ? URL.createObjectURL(f) : "");
                  }}
                />
              </label>

              <button
                type="button"
                className={`telegram-emoji-trigger ${showEmojiPicker ? "active" : ""}`}
                onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                title="Add emoji"
              >
                <Smile size={18} />
              </button>

              <textarea
                ref={textareaRef}
                id={`message-${id}`}
                value={body}
                onChange={(e) => {
                  setBody(e.target.value);
                  emitTyping();
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void handleSendMessage();
                  }
                }}
                maxLength={4000}
                rows={1}
                placeholder="Say something…"
                disabled={busy}
                className="telegram-textarea"
              />

              <Button
                type="submit"
                size="sm"
                className="telegram-send-btn"
                loading={busy} disabled={busy || (!body.trim() && !file)}
                title="Send message"
              >
                <Send size={15} />
              </Button>
            </form>
          </footer>
        ) : data.conversation.status === "CLOSED" ? (
          <div className="portal-chat-closed-card telegram-closed-bottom">
            <div className="portal-closed-header">
              <CheckCircle2 size={24} className="portal-closed-icon" />
              <div>
                <h4>Conversation Closed</h4>
                <p>This conversation has ended.</p>
              </div>
            </div>
            <p className="portal-closed-subtext">
              Your message history and delivered items remain accessible above. If you have any questions or need further assistance, connect directly with our support team:
            </p>
            <div className="portal-support-channels">
              {data.supportTelegramUsername && (
                <a
                  href={
                    data.supportTelegramUsername.startsWith("http")
                      ? data.supportTelegramUsername
                      : `https://t.me/${data.supportTelegramUsername.replace(/^@/, "")}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="portal-support-btn portal-support-telegram"
                >
                  <Send size={15} />
                  <span>Telegram Support (@{data.supportTelegramUsername.replace(/^@/, "")})</span>
                </a>
              )}
              {data.supportDiscordUsername && (
                <a
                  href={
                    data.supportDiscordUsername.startsWith("http")
                      ? data.supportDiscordUsername
                      : data.supportDiscordUsername.includes("discord.gg") ||
                        data.supportDiscordUsername.includes("discord.com")
                      ? data.supportDiscordUsername
                      : `https://discord.com/users/${data.supportDiscordUsername}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className="portal-support-btn portal-support-discord"
                >
                  <MessageSquare size={15} />
                  <span>Discord Support ({data.supportDiscordUsername})</span>
                </a>
              )}
            </div>
          </div>
        ) : (
          <div className="notice telegram-notice-bottom">
            {assignedElsewhere
              ? "Reassign this conversation before replying."
              : "Your fulfillment chat opens after payment is verified."}
            {!staff && (
              <div className="portal-actions">
                {data.order &&
                  !["VERIFIED", "REFUNDED"].includes(data.order.paymentStatus) && (
                    <Link href={`/account/orders/${data.order.id}/payment`}>
                      View payment
                    </Link>
                  )}
                <Link href="/account/support">Contact support</Link>
              </div>
            )}
          </div>
        )}

        {error && (
          <p className="error-notice telegram-error-notice" role="alert">
            {error}
          </p>
        )}
      </section>

      {/* ====================================================================
          3. FULL-SCREEN INLINE LIGHTBOX MODAL (No New Tabs)
          ==================================================================== */}
      {lightboxImage && (
        <div
          className="telegram-lightbox-backdrop"
          onClick={() => setLightboxImage(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Image preview lightbox"
        >
          <div
            className="telegram-lightbox-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="telegram-lightbox-header">
              <span className="telegram-lightbox-title">
                <FileText size={15} />
                <span>{lightboxImage.filename}</span>
                {lightboxImage.sizeBytes ? (
                  <small>({formatBytes(lightboxImage.sizeBytes)})</small>
                ) : null}
              </span>
              <div className="telegram-lightbox-actions">
                <a
                  href={lightboxImage.url}
                  download={lightboxImage.filename}
                  className="telegram-lightbox-btn"
                  title="Download image"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Download size={16} />
                </a>
                <button
                  type="button"
                  className="telegram-lightbox-close"
                  onClick={() => setLightboxImage(null)}
                  title="Close lightbox (Esc)"
                  aria-label="Close"
                >
                  <X size={20} />
                </button>
              </div>
            </div>
            <div className="telegram-lightbox-body">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxImage.url}
                alt={lightboxImage.filename}
                className="telegram-lightbox-img"
              />
            </div>
          </div>
        </div>
      )}

      {/* Admin Close Dialog */}
      <Dialog
        open={closeDialogOpen}
        onOpenChange={(open) => {
          setCloseDialogOpen(open);
          if (!open) setCloseError("");
        }}
      >
        <DialogContent className="portal-cancel-modal">
          <div className="portal-dialog-header">
            <CheckCircle2 className="accent-icon" size={28} />
            <DialogTitle>Complete Order & Close Chat</DialogTitle>
          </div>
          <DialogDescription className="portal-cancel-desc">
            Are you sure you want to mark this order delivered and close the chat?
            The customer will receive a delivery confirmation and this conversation
            will become read-only with direct links to your Telegram and Discord
            support channels.
          </DialogDescription>
          {closeError && (
            <p
              role="alert"
              style={{
                color: "#ef4444",
                background: "rgba(239, 68, 68, 0.1)",
                border: "1px solid rgba(239, 68, 68, 0.25)",
                padding: "8px 12px",
                borderRadius: "6px",
                fontSize: "13px",
                margin: "12px 0 0 0",
              }}
            >
              {closeError}
            </p>
          )}
          <div className="portal-dialog-actions">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCloseDialogOpen(false);
                setCloseError("");
              }}
              disabled={closeBusy}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onClick={handleCloseChat}
              disabled={closeBusy}
            >
              {closeBusy ? "Closing…" : "Yes, Mark Delivered & Close"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
