import { useLayoutEffect, useState } from "react";
import { useElementWidth, useMobile } from "../../src/hooks";
import {
  clampedFloatingPosition,
  createContextualToolbarBaseStyles,
} from "./contextualToolbar";

export default function useMenuOnRangeStyles(
  ref: React.RefObject<HTMLElement | null>,
  range: Range | null,
  frame: HTMLIFrameElement | null,
  contentRoot: HTMLElement | null,
) {
  const { isMobile } = useMobile();
  const menuWidth = useElementWidth(ref, range);
  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

  useLayoutEffect(() => {
    if (!range) {
      return;
    }

    const measure = () => {
      try {
        const rect = range.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) {
          setAnchorRect(null);
          return;
        }
        const iframeBounds = frame?.getBoundingClientRect();
        const left = rect.left + (iframeBounds?.left ?? 0);
        const top = rect.top + (iframeBounds?.top ?? 0);
        const translated = new DOMRect(left, top, rect.width, rect.height);

        if (
          iframeBounds
          && (translated.bottom < iframeBounds.top
            || translated.top > iframeBounds.bottom
            || translated.right < iframeBounds.left
            || translated.left > iframeBounds.right)
        ) {
          setAnchorRect(null);
          return;
        }

        setAnchorRect(translated);
      } catch {
        setAnchorRect(null);
      }
    };

    const iframeWindow = frame?.contentWindow;
    const iframeDocument = frame?.contentDocument;
    const visualViewport = window.visualViewport;
    const animationFrame = window.requestAnimationFrame(measure);
    measure();

    iframeWindow?.addEventListener("scroll", measure, { passive: true });
    iframeDocument?.addEventListener("scroll", measure, { passive: true, capture: true });
    iframeWindow?.addEventListener("resize", measure);
    window.addEventListener("resize", measure);
    visualViewport?.addEventListener("resize", measure);
    visualViewport?.addEventListener("scroll", measure);

    const resizeObserver = contentRoot && typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(measure)
      : null;
    if (contentRoot && resizeObserver) resizeObserver.observe(contentRoot);

    return () => {
      window.cancelAnimationFrame(animationFrame);
      iframeWindow?.removeEventListener("scroll", measure);
      iframeDocument?.removeEventListener("scroll", measure, true);
      iframeWindow?.removeEventListener("resize", measure);
      window.removeEventListener("resize", measure);
      visualViewport?.removeEventListener("resize", measure);
      visualViewport?.removeEventListener("scroll", measure);
      resizeObserver?.disconnect();
    };
  }, [contentRoot, frame, range]);

  const activeRect = range ? anchorRect : null;
  const estimatedWidth = menuWidth || (isMobile ? 162 : 138);
  const estimatedHeight = isMobile ? 58 : 50;
  const position = activeRect
    ? clampedFloatingPosition(activeRect, estimatedWidth, estimatedHeight, 10)
    : { top: 0, left: 0 };

  const base = createContextualToolbarBaseStyles(isMobile);

  return {
    visible: Boolean(activeRect),
    controlSize: base.controlSize,

    menuContainer: {
      ...base.menuSurface,
      ...position,
    },

    iconWrap: base.iconWrap,
    highlightIcon: base.highlightIcon,
    colorSwatch: base.colorSwatch,
    separator: base.separator,
  };
}
