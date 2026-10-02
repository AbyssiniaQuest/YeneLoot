import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
export const cn = (...inputs: ClassValue[]) => twMerge(clsx(inputs));
export const etb = (n: number) =>
  `${new Intl.NumberFormat("en-ET", { maximumFractionDigits: 2 }).format(n)} ETB`;
export const usd = (n: number) => `$${n.toFixed(2)}`;
export const label = (s: string) =>
  s
    .toLowerCase()
    .replaceAll("_", " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
