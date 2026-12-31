"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useClickOutside, useMobile } from "../src/hooks";
import { useDarkMode, useTableOfContents } from "../src/plugins";
import { ChevronDown, ChevronRight, TableOfContents, Times } from "./icons";
import { useFrameSessionOptional } from "./providers";
import styles from "./styles/TableOfContentsBar.module.css";

export function TableOfContentsBar() {
  const toc = useTableOfContents();
  const darkMode = useDarkMode()?.enabled ?? false;
  const frameSession = useFrameSessionOptional();
  const { isMobile, viewportInfo } = useMobile();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const activeItemRef = useRef<HTMLButtonElement | null>(null);

  const visible = Boolean(toc?.enabled && toc.available);
  const headings = toc?.headings;
  const headingPath = toc?.headingPath;
  const activeHeadingId = toc?.activeHeadingId ?? null;
  const hasHeadings = (headings?.length ?? 0) > 0;
  const isDropdownOpen = visible && hasHeadings && dropdownOpen;

  const ancestorIds = useMemo(() => {
    const ids = new Set<string>();
    if (!headingPath) return ids;
    for (let i = 0; i < headingPath.length - 1; i++) {
      ids.add(headingPath[i].id);
    }
    return ids;
  }, [headingPath]);

  const minLevel = useMemo(() => {
    if (!headings || headings.length === 0) return 1;
    let min = 6;
    for (const heading of headings) {
      if (heading.level < min) min = heading.level;
    }
    return min;
  }, [headings]);

  useClickOutside(rootRef as React.RefObject<HTMLElement>, () => {
    if (isDropdownOpen) setDropdownOpen(false);
  });

  useEffect(() => {
    if (!isDropdownOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setDropdownOpen(false);
    };

    document.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => document.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [isDropdownOpen]);

  // Collapse the dropdown if focus moves into the iframe document.
  useEffect(() => {
    if (!isDropdownOpen) return;
    const frame = frameSession?.session.frame;
    if (!frame) return;

    const handleBlur = () => {
      window.setTimeout(() => {
        if (document.activeElement === frame) setDropdownOpen(false);
      }, 0);
    };
    window.addEventListener("blur", handleBlur);
    return () => window.removeEventListener("blur", handleBlur);
  }, [frameSession?.session.frame, isDropdownOpen]);

  // Scroll the active innermost heading into view when opening the dropdown.
  useEffect(() => {
    if (!isDropdownOpen) return;
    const frame = window.requestAnimationFrame(() => {
      activeItemRef.current?.scrollIntoView({ block: "nearest" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [isDropdownOpen]);

  const hostStyle = useMemo<React.CSSProperties>(() => {
    const scale = viewportInfo.scale ?? 1;
    if (isMobile) {
      return {
        top: viewportInfo.offsetTop + 12,
        left: viewportInfo.offsetLeft,
        width: viewportInfo.visualWidth,
        ...(scale !== 1
          ? { transform: `scale(${1 / scale})`, transformOrigin: "top center" }
          : {}),
      };
    }

    return {
      top: 12,
      left: 0,
      right: 0,
    };
  }, [isMobile, viewportInfo]);

  const fullPathLabel = useMemo(
    () => (headingPath && headingPath.length > 0
      ? headingPath.map((item) => item.text).join(" / ")
      : "Table of contents"),
    [headingPath],
  );

  return (
    <div
      className={styles.viewportHost}
      style={hostStyle}
      data-theme={darkMode ? "dark" : undefined}
    >
      <AnimatePresence>
        {visible && toc && (
          <motion.div
            key="annotator-toc-bar"
            ref={rootRef}
            className={styles.anchor}
            initial={{ opacity: 0, y: -14 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ type: "spring", stiffness: 440, damping: 32 }}
          >
          <div className={styles.bar}>
            <button
              type="button"
              className={styles.trigger}
              disabled={!hasHeadings}
              aria-expanded={isDropdownOpen}
              aria-haspopup="true"
              aria-label={`Table of contents: ${fullPathLabel}`}
              title={fullPathLabel}
              onClick={() => setDropdownOpen((open) => !open)}
            >
              <span className={styles.iconBadge} aria-hidden="true">
                <TableOfContents size={14} />
              </span>

              {hasHeadings && headingPath && headingPath.length > 0 ? (
                <span className={styles.path}>
                  {headingPath.map((segment, index) => {
                    const isLast = index === headingPath.length - 1;
                    return (
                      <span
                        key={segment.id}
                        className={`${styles.pathSegment} ${isLast ? styles.pathSegmentCurrent : ""}`}
                      >
                        {index > 0 && (
                          <ChevronRight
                            size={12}
                            className={styles.pathSeparator}
                            aria-hidden="true"
                          />
                        )}
                        <span
                          className={`${styles.pathText} ${isLast ? styles.pathTextCurrent : ""}`}
                        >
                          {segment.text}
                        </span>
                      </span>
                    );
                  })}
                </span>
              ) : (
                <span className={styles.emptyLabel}>
                  No headings on this page
                </span>
              )}

              {hasHeadings && (
                <motion.span
                  className={styles.chevron}
                  aria-hidden="true"
                  animate={{ rotate: isDropdownOpen ? 180 : 0 }}
                  transition={{ duration: 0.16 }}
                >
                  <ChevronDown size={15} />
                </motion.span>
              )}
            </button>

            <span className={styles.divider} aria-hidden="true" />

            <button
              type="button"
              className={styles.closeButton}
              aria-label="Close table of contents"
              title="Close table of contents"
              onClick={() => {
                setDropdownOpen(false);
                toc.close();
              }}
            >
              <Times size={14} aria-hidden="true" />
            </button>
          </div>

          <AnimatePresence>
            {isDropdownOpen && headings && (
              <motion.nav
                key="annotator-toc-dropdown"
                aria-label="Table of contents"
                className={styles.dropdown}
                initial={{ opacity: 0, y: -8, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.98 }}
                transition={{ type: "spring", stiffness: 460, damping: 34 }}
              >
                <ul className={styles.list}>
                  {headings.map((heading) => {
                    const isCurrent = heading.id === activeHeadingId;
                    const isAncestor = ancestorIds.has(heading.id);
                    const depth = Math.min(4, Math.max(0, heading.level - minLevel));
                    const paddingLeft = 14 + depth * 14;

                    return (
                      <li key={heading.id}>
                        <button
                          ref={isCurrent ? activeItemRef : undefined}
                          type="button"
                          aria-current={isCurrent ? "location" : undefined}
                          className={`${styles.itemButton} ${
                            isCurrent
                              ? styles.itemCurrent
                              : isAncestor
                                ? styles.itemAncestor
                                : ""
                          }`}
                          style={{ paddingLeft }}
                          title={heading.text}
                          onClick={() => {
                            toc.scrollToHeading(heading.id);
                            setDropdownOpen(false);
                          }}
                        >
                          <span className={styles.itemText}>{heading.text}</span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </motion.nav>
            )}
          </AnimatePresence>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default TableOfContentsBar;
