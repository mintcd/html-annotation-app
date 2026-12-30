"use client";

import { usePasteHtml } from "../src/plugins";
import { IconButton } from "./design-system/icon-button";
import { PasteHtml } from "./icons";

export function PasteHtmlButton() {
  const state = usePasteHtml();
  if (!state) return null;

  return (
    <IconButton
      label="Paste page HTML"
      title="Paste HTML when page content is blocked"
      size="small"
      onClick={() => state.open()}
    >
      <PasteHtml size={13} />
    </IconButton>
  );
}
