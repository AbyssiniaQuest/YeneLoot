"use client";
import { Copy } from "lucide-react";
import { toast } from "sonner";
import { copyText } from "@/lib/clipboard";
export function CopyButton({
  value,
  epic = false,
  label,
}: {
  value: string;
  epic?: boolean;
  label?: string;
}) {
  return (
    <button
      className="copy-button"
      type="button"
      title={epic ? "Copy Username" : `Copy ${label ?? value}`}
      aria-label={
        epic ? `Copy Epic username ${value}` : `Copy ${label ?? value}`
      }
      onClick={async () => {
        if (await copyText(value))
          toast.success(epic ? "Epic username copied" : "Copied");
        else toast.error("Copy failed. Select and copy the text manually.");
      }}
    >
      <Copy size={16} />
      {epic && <span>Copy Username</span>}
    </button>
  );
}
export function CopyableValue({
  value,
  label,
  epic = false,
}: {
  value: string;
  label: string;
  epic?: boolean;
}) {
  return (
    <div className="copy-value">
      <div>
        <small>{label}</small>
        <strong>{value}</strong>
      </div>
      <CopyButton value={value} label={label} epic={epic} />
    </div>
  );
}
