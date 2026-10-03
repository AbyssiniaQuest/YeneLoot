"use client";
import { useEffect } from "react";

/**
 * Keeps two CSS hooks in sync with the visual viewport so fixed/sticky layouts
 * (chat windows, dropdowns) behave when the on-screen keyboard opens:
 *   --vvh              the height actually visible to the user
 *   html[data-kb-open] set while the keyboard is covering part of the screen
 * Presentation only; nothing here touches application state.
 */
export function ViewportGuard() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const root = document.documentElement;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        root.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
        const typing =
          document.activeElement instanceof HTMLElement &&
          document.activeElement.matches("input, textarea, select");
        const keyboard = typing && vv.height < window.innerHeight - 140;
        if (keyboard) {
          if (!root.hasAttribute("data-kb-open")) {
            root.setAttribute("data-kb-open", "");
            document
              .querySelector(".telegram-chat-layout")
              ?.scrollIntoView({ block: "start" });
          }
        } else root.removeAttribute("data-kb-open");
      });
    };
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    document.addEventListener("focusout", update);
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      document.removeEventListener("focusout", update);
      root.style.removeProperty("--vvh");
      root.removeAttribute("data-kb-open");
    };
  }, []);
  return null;
}
