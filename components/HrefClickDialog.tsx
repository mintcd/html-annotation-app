"use client";

import { useHrefClick } from "../src/plugins";
import ActionDialog from "./ActionDialog";
import { OverlayFocusScope } from "./overlay";
import annotationStyles from "./styles/Annotator.styles";

export function HrefClickDialog() {
  const state = useHrefClick();
  if (!state?.pendingHref) return null;

  const href = state.pendingHref;
  return (
    <OverlayFocusScope>
      <ActionDialog
        message={(
          <>
            <div style={annotationStyles.promptTitle}>Where should this link open?</div>
            <div style={annotationStyles.promptDescription}>
              Keep working inside the annotation workspace, or open the original page in a new tab.
            </div>
            <em style={annotationStyles.externalUrl}>{href}</em>
          </>
        )}
        actions={[
          { label: "Open in Annotator", action: () => void state.openInAnnotator(href), variant: "primary" },
          { label: "Open original", action: () => state.openOriginal(href), variant: "secondary" },
          { label: "Cancel", action: state.close, variant: "neutral" },
        ]}
        onClose={state.close}
      />
    </OverlayFocusScope>
  );
}
