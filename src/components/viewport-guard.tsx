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
    // Tallest layout viewport seen (keyboard closed). Android Chrome shrinks
    // the layout viewport itself when the keyboard opens, iOS only shrinks the
    // visual one, so both are compared against this baseline.
    let baseline = Math.max(window.innerHeight, vv.height);
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const typing =
          document.activeElement instanceof HTMLElement &&
          document.activeElement.matches("input, textarea, select");
        // A taller viewport with no field focused is a rotation or toolbar
        // change, not a keyboard, so it becomes the new baseline.
        if (!typing || window.innerHeight > baseline)
          baseline = Math.max(window.innerHeight, vv.height);
        root.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
        // iOS pans the visual viewport instead of resizing the page.
        root.style.setProperty("--vvt", `${Math.round(vv.offsetTop)}px`);
        const keyboard = typing && vv.height < baseline - 140;
        if (keyboard) root.setAttribute("data-kb-open", "");
        else root.removeAttribute("data-kb-open");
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
      root.style.removeProperty("--vvt");
      root.removeAttribute("data-kb-open");
    };
  }, []);
  return null;
}
