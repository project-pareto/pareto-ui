import React, { useEffect, useRef, useState } from "react";
import { Alert, Box, LinearProgress, Snackbar, Typography } from "@mui/material";
import AutoAwesomeIcon from "@mui/icons-material/AutoAwesome";
import { useAIPrompt } from "../../context/AIPromptContext";

export default function AIPromptStatusBar(): JSX.Element | null {
  const { isAvailable, isPanelOpen, status, errorMessage, requestKind } = useAIPrompt();
  const [open, setOpen] = useState(false);
  const terminalAcknowledgedRef = useRef(false);
  const suppressedByPanel = isPanelOpen && requestKind !== "optimization-diagnosis";

  useEffect(() => {
    if (status === "idle") {
      terminalAcknowledgedRef.current = false;
      setOpen(false);
      return;
    }
    if (status === "running") {
      terminalAcknowledgedRef.current = false;
      setOpen(!suppressedByPanel);
      return;
    }
    if (suppressedByPanel) {
      terminalAcknowledgedRef.current = true;
      setOpen(false);
    } else if (!terminalAcknowledgedRef.current) {
      setOpen(true);
    }
  }, [status, suppressedByPanel]);

  const handleClose = () => {
    if (status !== "running") {
      terminalAcknowledgedRef.current = true;
    }
    setOpen(false);
  };

  if (!isAvailable || suppressedByPanel || status === "idle") return null;

  const isRunning = status === "running";
  const severity = status === "error" ? "warning" : "info";
  const message =
    status === "running"
      ? requestKind === "optimization-diagnosis"
        ? "AI is diagnosing the optimization failure."
        : "AI is filling your scenario inputs."
      : status === "success"
      ? requestKind === "optimization-diagnosis"
        ? "AI diagnosis completed. Review the suggested next steps."
        : "AI data update completed. Review your inputs."
      : errorMessage || "AI request needs attention.";

  return (
    <Snackbar
      open={open}
      anchorOrigin={{ vertical: "bottom", horizontal: "right" }}
      autoHideDuration={isRunning ? undefined : 8000}
      onClose={handleClose}
      style={{ marginBottom: "50px" }}
    >
      <Alert
        icon={<AutoAwesomeIcon fontSize="small" />}
        severity={severity}
        onClose={handleClose}
        sx={{ minWidth: 320, alignItems: "flex-start" }}
      >
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {message}
        </Typography>
        {isRunning && (
          <Box sx={{ mt: 1 }}>
            <LinearProgress />
          </Box>
        )}
      </Alert>
    </Snackbar>
  );
}
