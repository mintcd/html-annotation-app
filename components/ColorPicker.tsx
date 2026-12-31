"use client";
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useHotkey, useMobile } from "../src/hooks";
import { resolveHighlightColor } from "../src/core/domain/records";
import colorPickerStyles from "./styles/ColorPicker.styles";
import { useFrameSessionOptional } from "./providers";

type ColorPickerProps = {
  colors: readonly HighlightColor[];
  onColorSelect: (color: string) => void;
  onClose: () => void;
  currentColor?: string;
  // Accept either a precomputed anchor rect or an annotation id so the picker
  // can compute its own anchor rect lazily.
  anchorRect?: {
    top: number;
    left: number;
    right: number;
    bottom: number;
    width: number;
    height: number;
  } | null;
  anchorId?: string | null;
};

export default function ColorPicker({
  colors,
  onColorSelect,
  onClose,
  currentColor,
  anchorRect,
  anchorId,
}: ColorPickerProps) {
  const { isMobile, viewportInfo } = useMobile();
  const [activeColorId, setActiveColorId] = useState<string | null>(null);
  const colorButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const frameSession = useFrameSessionOptional();
  const selectedColorId = useMemo(
    () => resolveHighlightColor(currentColor, colors)?.id ?? currentColor,
    [colors, currentColor],
  );

  const computedAnchorRect = useMemo(() => {
    if (!anchorId) return anchorRect ?? null;
    return frameSession?.session.getHighlightRect(anchorId) ?? anchorRect ?? null;
  }, [anchorId, anchorRect, frameSession?.session]);

  useEffect(() => {
    previouslyFocused.current = document.activeElement as HTMLElement | null;
    const selectedIndex = Math.max(0, colors.findIndex((color) => color.id === selectedColorId));
    const frame = window.requestAnimationFrame(() => colorButtonRefs.current[selectedIndex]?.focus());

    return () => {
      window.cancelAnimationFrame(frame);
      if (previouslyFocused.current?.isConnected) previouslyFocused.current.focus();
    };
  }, [selectedColorId, colors]);

  useHotkey((e) => e.key === 'Escape', onClose);

  const handleColorKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (colors.length === 0) return;

    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % colors.length;
    } else if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + colors.length) % colors.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = colors.length - 1;
    } else if (event.key === 'Tab') {
      nextIndex = event.shiftKey
        ? (index - 1 + colors.length) % colors.length
        : (index + 1) % colors.length;
    }

    if (nextIndex !== null) {
      event.preventDefault();
      colorButtonRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <>
      <button
        type="button"
        aria-label="Close color picker"
        tabIndex={-1}
        style={colorPickerStyles.backdrop}
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="highlight-color-title"
        style={colorPickerStyles.panel(viewportInfo, computedAnchorRect, isMobile)}
      >
        <div style={colorPickerStyles.header}>
          <span id="highlight-color-title" style={colorPickerStyles.title}>Highlight color</span>
          <span style={colorPickerStyles.hint}>Choose a color</span>
        </div>
        {colors.length === 0 ? (
          <p style={colorPickerStyles.emptyState}>No highlight colors defined.</p>
        ) : (
          <div role="radiogroup" aria-label="Highlight colors" style={colorPickerStyles.colorGrid}>
            {colors.map((color, index) => {
              const isSelected = selectedColorId === color.id;
              const semantics = color.semantics.trim() || color.color;
              return (
                <button
                  ref={(element) => { colorButtonRefs.current[index] = element; }}
                  key={color.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  tabIndex={isSelected || (!selectedColorId && index === 0) ? 0 : -1}
                  onClick={() => onColorSelect(color.id)}
                  onKeyDown={(event) => handleColorKeyDown(event, index)}
                  onPointerEnter={() => setActiveColorId(color.id)}
                  onPointerLeave={() => setActiveColorId(null)}
                  onFocus={() => setActiveColorId(color.id)}
                  onBlur={() => setActiveColorId(null)}
                  title={`${semantics} (${color.color})`}
                  style={colorPickerStyles.colorButton(color.color, isSelected, activeColorId === color.id, isMobile)}
                  aria-label={`${semantics}${isSelected ? ', selected' : ''}`}
                >
                  {isSelected && <span style={colorPickerStyles.checkmark} aria-hidden="true">✓</span>}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
