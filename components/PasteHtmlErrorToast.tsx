"use client";

import { usePasteHtml } from "../src/plugins";
import { Button } from "./design-system/button";
import annotationStyles from "./styles/Annotator.styles";

export function PasteHtmlErrorToast() {
  const state = usePasteHtml();
  if (!state || !state.frameError || state.isOpen) return null;

  return (
    <div role="alert" style={annotationStyles.errorToast}>
      <span style={annotationStyles.errorCopy}>
        <strong style={annotationStyles.errorTitle}>Page unavailable</strong>
        <span style={annotationStyles.errorDescription}>
          Load a saved copy of the page source to continue.
        </span>
      </span>
      <Button variant="secondary" size="small" onClick={() => state.open()}>
        Paste HTML
      </Button>
    </div>
  );
}
