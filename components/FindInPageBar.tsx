"use client";

import React, { useEffect, useMemo, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useMobile } from "../src/hooks";
import { useDarkMode, useFindInPage, useTableOfContents } from "../src/plugins";
import {
  ChevronDown,
  ChevronUp,
  MatchCase,
  Search,
  Times,
  WholeWord,
} from "./icons";
import styles from "./styles/FindInPageBar.module.css";

export function FindInPageBar() {
  const find = useFindInPage();
  const darkMode = useDarkMode()?.enabled ?? false;
  const toc = useTableOfContents();
  const { isMobile, viewportInfo } = useMobile();

  const inputRef = useRef<HTMLInputElement>(null);

  const visible = Boolean(find?.open && find.available);
  const tocVisible = Boolean(toc?.enabled && toc.available);
  const focusVersion = find?.focusVersion ?? 0;

  useEffect(() => {
    if (!visible) return;
    const frame = window.requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusVersion, visible]);

  const hostStyle = useMemo<React.CSSProperties>(() => {
    const scale = viewportInfo.scale ?? 1;
    const topBase = tocVisible ? 64 : 12;

    if (isMobile) {
      return {
        top: viewportInfo.offsetTop + topBase,
        left: viewportInfo.offsetLeft,
        width: viewportInfo.visualWidth,
        ...(scale !== 1
          ? { transform: `scale(${1 / scale})`, transformOrigin: "top center" }
          : {}),
      };
    }

    return {
      top: topBase,
      left: 0,
      right: 0,
    };
  }, [isMobile, tocVisible, viewportInfo]);

  const hasQuery = Boolean(find?.query.trim());
  const matchCount = find?.matchCount ?? 0;
  const activeIndex = find?.activeIndex ?? -1;
  const countLabel = !hasQuery
    ? ""
    : matchCount === 0
      ? "0 / 0"
      : `${activeIndex + 1} / ${matchCount}${find?.truncated ? "+" : ""}`;

  return (
    <div
      className={styles.viewportHost}
      style={hostStyle}
      data-theme={darkMode ? "dark" : undefined}
    >
      <AnimatePresence>
        {visible && find && (
          <motion.div
            key="annotator-find-in-page-bar"
            role="search"
            aria-label="Find in page"
            className={styles.anchor}
            initial={{ opacity: 0, y: -14, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 460, damping: 34 }}
          >
            <div className={styles.bar}>
              <span className={styles.searchIcon} aria-hidden="true">
                <Search size={15} />
              </span>

              <input
                ref={inputRef}
                type="search"
                className={styles.input}
                value={find.query}
                placeholder="Find in page"
                aria-label="Find in page"
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => find.setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    if (event.shiftKey) find.previous();
                    else find.next();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    find.close();
                  }
                }}
              />

              {countLabel && (
                <span
                  className={`${styles.count} ${matchCount === 0 ? styles.countEmpty : ""}`}
                  aria-live="polite"
                >
                  {countLabel}
                </span>
              )}

              <div className={styles.optionGroup}>
                <button
                  type="button"
                  className={`${styles.optionButton} ${
                    find.matchCase ? styles.optionButtonActive : ""
                  }`}
                  aria-label="Match case"
                  aria-pressed={find.matchCase}
                  title="Match case"
                  onClick={find.toggleMatchCase}
                >
                  <MatchCase size={15} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  className={`${styles.optionButton} ${
                    find.wholeWord ? styles.optionButtonActive : ""
                  }`}
                  aria-label="Match whole word"
                  aria-pressed={find.wholeWord}
                  title="Match whole word"
                  onClick={find.toggleWholeWord}
                >
                  <WholeWord size={15} aria-hidden="true" />
                </button>
              </div>

              <span className={styles.divider} aria-hidden="true" />

              <div className={styles.navGroup}>
                <button
                  type="button"
                  className={styles.navButton}
                  disabled={matchCount === 0}
                  aria-label="Previous match"
                  title="Previous match (Shift+Enter)"
                  onClick={find.previous}
                >
                  <ChevronUp size={15} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  className={styles.navButton}
                  disabled={matchCount === 0}
                  aria-label="Next match"
                  title="Next match (Enter)"
                  onClick={find.next}
                >
                  <ChevronDown size={15} aria-hidden="true" />
                </button>

                <button
                  type="button"
                  className={styles.navButton}
                  aria-label="Close find in page"
                  title="Close (Esc)"
                  onClick={find.close}
                >
                  <Times size={14} aria-hidden="true" />
                </button>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default FindInPageBar;
