const pageNoteEditorStyles = {
  section: (mode: "compact" | "dashboard" | "modal"): React.CSSProperties => ({
    flex: "0 0 auto",
    margin: mode === "compact" ? "var(--ds-space-3) var(--ds-space-3) 0" : mode === "modal" ? 0 : "0 0 1rem",
    padding: mode === "compact" ? "var(--ds-space-3)" : mode === "modal" ? 0 : "1rem",
    border: mode === "modal" ? 0 : "1px solid var(--ds-color-border)",
    borderRadius: mode === "modal" ? 0 : "var(--ds-radius-lg)",
    color: "var(--ds-color-text)",
    background: mode === "modal"
      ? "transparent"
      : mode === "compact"
        ? "var(--ds-color-surface-subtle)"
        : "rgba(255, 255, 255, 0.84)",
    boxShadow: mode === "dashboard" ? "0 1px 2px rgba(28, 32, 46, 0.03)" : "none",
  }),

  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "var(--ds-space-2)",
    marginBottom: "var(--ds-space-2)",
  },

  label: {
    color: "var(--ds-color-text)",
    fontSize: "var(--ds-font-size-xs)",
    fontWeight: "var(--ds-font-weight-bold)",
    letterSpacing: "0.075em",
    textTransform: "uppercase" as const,
  },

  status: (tone: "neutral" | "success" | "danger"): React.CSSProperties => ({
    minWidth: 0,
    overflow: "hidden",
    color: tone === "danger"
      ? "var(--ds-color-danger)"
      : tone === "success"
        ? "var(--ds-color-success)"
        : "var(--ds-color-text-tertiary)",
    fontSize: "0.6875rem",
    fontWeight: 650,
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  }),

  editorSurface: (
    mode: "compact" | "dashboard" | "modal",
    active: boolean,
    disabled: boolean,
  ): React.CSSProperties => ({
    width: "100%",
    minHeight: mode === "modal" ? 210 : mode === "compact" ? 86 : 124,
    maxHeight: mode === "modal" ? "48dvh" : undefined,
    overflowY: mode === "modal" ? "auto" : undefined,
    boxSizing: "border-box",
    padding: mode === "compact" ? "var(--ds-space-3)" : "0.9rem",
    border: `1px solid ${active ? "var(--ds-color-focus)" : "var(--ds-color-border)"}`,
    borderRadius: mode === "modal" ? "var(--ds-radius-lg)" : "var(--ds-radius-md)",
    color: "var(--ds-color-text)",
    background: disabled ? "var(--ds-color-surface-subtle)" : mode === "modal" ? "var(--ds-color-surface-subtle)" : "var(--ds-color-surface)",
    boxShadow: active ? "var(--ds-focus-ring)" : "inset 0 1px 2px rgba(21, 32, 51, 0.04)",
    cursor: disabled ? "not-allowed" : "text",
    font: "inherit",
    fontSize: mode === "compact" ? "var(--ds-font-size-xs)" : "0.875rem",
    lineHeight: "var(--ds-line-height-relaxed)",
    outline: "none",
    overflowWrap: "anywhere",
    transition: [
      "border-color var(--ds-motion-fast) var(--ds-ease-standard)",
      "box-shadow var(--ds-motion-fast) var(--ds-ease-standard)",
    ].join(", "),
  }),

  placeholder: {
    color: "var(--ds-color-text-tertiary)",
  },

  actions: {
    marginTop: "var(--ds-space-2)",
    display: "flex",
    flexWrap: "wrap" as const,
    alignItems: "center",
    justifyContent: "flex-end",
    gap: "var(--ds-space-1)",
  },
};

export default pageNoteEditorStyles;
