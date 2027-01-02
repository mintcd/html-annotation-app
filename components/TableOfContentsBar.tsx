"use client";

import React, { useEffect, useRef, useState } from "react";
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

  const ancestorIds = new Set(headingPath?.slice(0, -1).map((heading) => heading.id));
  const minLevel = headings?.length
    ? headings.reduce((min, heading) => Math.min(min, heading.level), 6)
    : 1;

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

  const scale = viewportInfo.scale ?? 1;
  const topBase = 12;
  const hostStyle: React.CSSProperties = isMobile
    ? {
        top: viewportInfo.offsetTop + topBase,
        left: viewportInfo.offsetLeft,
        width: viewportInfo.visualWidth,
        ...(scale !== 1
          ? { transform: `scale(${1 / scale})`, transformOrigin: "top center" }
          : {}),
      }
    : { top: topBase, left: 0, right: 0 };

  const fullPathLabel = headingPath && headingPath.length > 0
    ? headingPath.map((item) => item.text).join(" / ")
    : "Table of contents";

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
