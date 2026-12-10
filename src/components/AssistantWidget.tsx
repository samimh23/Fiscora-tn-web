import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Fab,
  FormControl,
  IconButton,
  InputLabel,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  AutoAwesomeOutlined,
  CloseRounded,
  LaunchRounded,
  RestartAltRounded,
  SendRounded,
  SmartToyOutlined,
  SyncRounded,
} from "@mui/icons-material";
import { useLocation, useNavigate } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { useOptionalWorkSession } from "../time-tracking/WorkSessionContext";
import { useCurrentDossier } from "../hooks/useDossierSelection";
import { useAssistantRequest } from "../features/assistant/useAssistantRequest";
import {
  AssistantAnswerDetails,
  AssistantRequestStatus,
  AssistantStopButton,
} from "../features/assistant/AssistantAnswerDetails";
import { AnswerText } from "../features/assistant/AnswerText";
import {
  conversationStorageKey,
  fetchAssistantHistory,
  readConversationStartedAt,
  startNewConversation,
  turnsToMessages,
  type AssistantAction,
  type AssistantCitation,
  type AssistantHistoryCursor,
  type AssistantMessage,
} from "../features/assistant/history";

interface WidgetAnswer {
  id: string;
  answer: string;
  citations: AssistantCitation[];
  actions?: AssistantAction[];
  scope?: string;
  model?: string;
}

function requestError(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "L’assistant n’a pas pu répondre. Réessayez dans un instant.";
}

export function AssistantWidget() {
  const { organization, can, session } = useAuth();
  const workSession = useOptionalWorkSession()?.session ?? null;
  const location = useLocation();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const {
    dossierId,
    selectDossier: setDossierId,
    dossiers,
  } = useCurrentDossier();
  const [question, setQuestion] = useState("");
  const [error, setError] = useState("");
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyCursor, setHistoryCursor] =
    useState<AssistantHistoryCursor | null>(null);
  const [conversationStartedAt, setConversationStartedAt] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);
  const organizationId = organization?.id ?? "";
  const isClientPortal =
    organization?.role.toLocaleLowerCase("fr").includes("portail client") ??
    false;
  const conversationKey = conversationStorageKey(
    organizationId,
    dossierId,
    session?.user.id ?? "anonymous",
  );
  const historyEpoch = useRef(0);
  useEffect(() => {
    setMessages([]);
    setQuestion("");
    setError("");
  }, [organizationId]);

  useEffect(() => {
    const epoch = ++historyEpoch.current;
    setHistoryLoading(false);
    if (!open || !organizationId || !dossierId) return;
    let active = true;
    const startedAt = readConversationStartedAt(conversationKey);
    setConversationStartedAt(startedAt);
    setMessages([]);
    setQuestion("");
    setError("");
    setHistoryCursor(null);
    setHistoryLoading(true);
    fetchAssistantHistory(organizationId, dossierId, startedAt)
      .then((page) => {
        if (!active || epoch !== historyEpoch.current) return;
        setMessages(turnsToMessages(page.items));
        setHistoryCursor(page.nextCursor);
      })
      .catch((reason) => {
        if (active && epoch === historyEpoch.current)
          setError(requestError(reason));
      })
      .finally(() => {
        if (active && epoch === historyEpoch.current) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [conversationKey, dossierId, open, organizationId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const accountingEndpoint = `/api/organizations/${organizationId}/dossiers/${dossierId}/assistant`;
  const ask = useAssistantRequest<
    WidgetAnswer,
    { text: string; messageId: string }
  >({
    scope: `${conversationKey}:${conversationStartedAt}`,
    request: ({ text }, signal) =>
      api.post<WidgetAnswer>(
        `/api/organizations/${organizationId}/assistant/ask`,
        {
          question: text,
          currentPath: `${location.pathname}${location.search}`,
          dossierId: dossierId || undefined,
          conversationStartedAt: conversationStartedAt || undefined,
        },
        { signal },
      ),
    onSuccess: (result, request) => {
      setError("");
      setMessages((current) => [
        ...current.map((message) =>
          message.id === request.messageId
            ? { ...message, status: undefined, error: undefined }
            : message,
        ),
        {
          id: result.id,
          turnId: result.id,
          role: "assistant",
          text: result.answer,
          citations: result.citations,
          actions: result.actions,
          scope: result.scope,
          model: result.model,
        },
      ]);
    },
    onError: (reason, request) => {
      setMessages((current) =>
        current.map((item) =>
          item.id === request.messageId
            ? { ...item, status: "failed", error: requestError(reason) }
            : item,
        ),
      );
      setQuestion(request.text);
    },
    onCancel: (request) => {
      setMessages((current) =>
        current.map((item) =>
          item.id === request.messageId
            ? {
                ...item,
                status: "stopped",
                error:
                  "Attente arrêtée. Le traitement envoyé peut encore se terminer sur le serveur.",
              }
            : item,
        ),
      );
      setQuestion(request.text);
    },
  });

  const reindex = useMutation({
    mutationFn: () => api.post(`${accountingEndpoint}/reindex`),
    onSuccess: () => setError(""),
    onError: (reason) => setError(requestError(reason)),
  });

  const chooseDossier = (value: string) => {
    setDossierId(value);
    setMessages([]);
    setError("");
  };

  const newConversation = () => {
    ask.reset();
    historyEpoch.current++;
    setHistoryLoading(false);
    const startedAt = startNewConversation(conversationKey);
    setConversationStartedAt(startedAt);
    setMessages([]);
    setQuestion("");
    setHistoryCursor(null);
    setError("");
  };

  const loadOlder = async () => {
    if (!historyCursor || historyLoading) return;
    setHistoryLoading(true);
    const epoch = historyEpoch.current;
    try {
      const page = await fetchAssistantHistory(
        organizationId,
        dossierId,
        conversationStartedAt,
        historyCursor,
      );
      if (epoch !== historyEpoch.current) return;
      setMessages((current) => [...turnsToMessages(page.items), ...current]);
      setHistoryCursor(page.nextCursor);
    } catch (reason) {
      if (epoch === historyEpoch.current) setError(requestError(reason));
    } finally {
      if (epoch === historyEpoch.current) setHistoryLoading(false);
    }
  };

  const send = () => {
    const clean = question.trim();
    if (!clean || !organizationId || ask.isPending || historyLoading) return;
    const messageId = `user-${crypto.randomUUID()}`;
    setMessages((current) => [
      ...current,
      { id: messageId, role: "user", text: clean },
    ]);
    setQuestion("");
    setError("");
    ask.mutate({ text: clean, messageId });
  };

  const retryQuestion = (message: AssistantMessage) => {
    if (ask.isPending || historyLoading) return;
    setMessages((current) =>
      current.map((item) =>
        item.id === message.id
          ? { ...item, status: undefined, error: undefined }
          : item,
      ),
    );
    setQuestion("");
    ask.mutate({ text: message.text, messageId: message.id });
  };

  const launcherBottom = workSession ? 112 : 20;
  const panelBottom = workSession ? 178 : 88;

  return (
    <>
      {open && (
        <Paper
          role="dialog"
          aria-label="Assistant Fiscora"
          elevation={16}
          sx={{
            position: "fixed",
            zIndex: 1350,
            insetInlineEnd: { xs: 12, sm: 24 },
            bottom: panelBottom,
            width: { xs: "calc(100% - 24px)", sm: 390 },
            height: { xs: "min(640px, calc(100vh - 120px))", sm: 570 },
            overflow: "hidden",
            display: "flex",
            flexDirection: "column",
            borderRadius: 3,
            border: "1px solid",
            borderColor: "divider",
          }}
        >
          <Box sx={{ bgcolor: "#103f33", color: "white", p: 2 }}>
            <Stack direction="row" spacing={1.25} sx={{ alignItems: "center" }}>
              <Box
                sx={{
                  width: 38,
                  height: 38,
                  borderRadius: 2,
                  display: "grid",
                  placeItems: "center",
                  bgcolor: "rgba(255,255,255,.12)",
                }}
              >
                <AutoAwesomeOutlined />
              </Box>
              <Box sx={{ flex: 1, minWidth: 0 }}>
                <Typography sx={{ fontWeight: 800 }}>
                  Assistant Fiscora
                </Typography>
                <Typography
                  variant="caption"
                  sx={{ color: "rgba(255,255,255,.72)" }}
                >
                  Guides, documents et données financières
                </Typography>
              </Box>
              {!isClientPortal && (
                <Tooltip title="Ouvrir l’espace complet">
                  <IconButton
                    aria-label="Ouvrir l’assistant complet"
                    onClick={() =>
                      navigate(
                        `/assistant${dossierId ? `?dossierId=${dossierId}` : ""}`,
                      )
                    }
                    sx={{ color: "white" }}
                  >
                    <LaunchRounded fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
              {messages.length > 0 && (
                <Tooltip title="Nouvelle conversation">
                  <IconButton
                    aria-label="Nouvelle conversation"
                    onClick={newConversation}
                    sx={{ color: "white" }}
                  >
                    <RestartAltRounded fontSize="small" />
                  </IconButton>
                </Tooltip>
              )}
              <IconButton
                aria-label="Fermer l’assistant"
                onClick={() => setOpen(false)}
                sx={{ color: "white" }}
              >
                <CloseRounded />
              </IconButton>
            </Stack>
          </Box>

          <Stack
            direction="row"
            spacing={1}
            sx={{ p: 1.5, alignItems: "center" }}
          >
            <FormControl size="small" fullWidth>
              <InputLabel id="assistant-dossier-label">
                Dossier client
              </InputLabel>
              <Select
                labelId="assistant-dossier-label"
                value={dossierId}
                label="Dossier client"
                onChange={(event) => chooseDossier(event.target.value)}
                MenuProps={{ sx: { zIndex: 1500 } }}
              >
                {dossiers.data?.items.map((item) => (
                  <MenuItem key={item.id} value={item.id}>
                    {item.legalName}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            {can("documents.validate") && (
              <Tooltip title="Reconstruire l’index des sources">
                <span>
                  <IconButton
                    aria-label="Reconstruire l’index des sources"
                    onClick={() => reindex.mutate()}
                    disabled={!dossierId || reindex.isPending}
                  >
                    {reindex.isPending ? (
                      <CircularProgress size={20} />
                    ) : (
                      <SyncRounded />
                    )}
                  </IconButton>
                </span>
              </Tooltip>
            )}
          </Stack>

          <Box
            aria-live="polite"
            sx={{ flex: 1, overflowY: "auto", px: 1.5, pb: 1.5 }}
          >
            {error && (
              <Alert
                severity="error"
                onClose={() => setError("")}
                sx={{ mb: 1.5 }}
              >
                {error}
              </Alert>
            )}
            {!messages.length ? (
              <Stack
                spacing={1.5}
                sx={{
                  height: "100%",
                  alignItems: "center",
                  justifyContent: "center",
                  textAlign: "center",
                  px: 2,
                }}
              >
                <SmartToyOutlined
                  sx={{ fontSize: 42, color: "primary.main" }}
                />
                <Box>
                  <Typography sx={{ fontWeight: 800 }}>
                    Comment puis-je vous aider ?
                  </Typography>
                  <Typography
                    variant="body2"
                    color="text.secondary"
                    sx={{ mt: 0.5 }}
                  >
                    Demandez comment réaliser une tâche sur la page actuelle, ou
                    interrogez les documents, soldes, règlements et états
                    financiers du dossier choisi, selon vos permissions.
                  </Typography>
                </Box>
              </Stack>
            ) : (
              <Stack spacing={1.25}>
                {historyCursor && (
                  <Button
                    size="small"
                    color="inherit"
                    onClick={() => void loadOlder()}
                    disabled={historyLoading}
                    sx={{ alignSelf: "center" }}
                  >
                    {historyLoading ? "Chargement…" : "Charger les précédents"}
                  </Button>
                )}
                {messages.map((message) => (
                  <Box
                    key={message.id}
                    sx={{
                      alignSelf:
                        message.role === "user" ? "flex-end" : "flex-start",
                      maxWidth: "88%",
                      bgcolor:
                        message.role === "user" ? "primary.main" : "grey.100",
                      color:
                        message.role === "user"
                          ? "primary.contrastText"
                          : "text.primary",
                      borderRadius: 2,
                      px: 1.5,
                      py: 1.1,
                    }}
                  >
                    {message.role === "assistant" ? (
                      <Typography variant="body2" component="div">
                        <AnswerText
                          text={message.text}
                          citations={message.citations}
                        />
                      </Typography>
                    ) : (
                      <Typography
                        variant="body2"
                        sx={{ whiteSpace: "pre-wrap" }}
                      >
                        {message.text}
                      </Typography>
                    )}
                    {message.role === "assistant" && (
                      <AssistantAnswerDetails
                        message={message}
                        organizationId={organizationId}
                        dossierId={dossierId}
                        compact
                      />
                    )}
                    <AssistantRequestStatus
                      message={message}
                      onRetry={() => retryQuestion(message)}
                    />
                    {message.actions?.length ? (
                      <Stack
                        direction="row"
                        sx={{ mt: 1, gap: 0.75, flexWrap: "wrap" }}
                      >
                        {message.actions.map((action) => (
                          <Chip
                            key={`${message.id}-${action.path}`}
                            size="small"
                            icon={<LaunchRounded />}
                            label={action.label}
                            color="primary"
                            variant="outlined"
                            onClick={() => navigate(action.path)}
                            sx={{ bgcolor: "white" }}
                          />
                        ))}
                      </Stack>
                    ) : null}
                  </Box>
                ))}
                {ask.isPending && (
                  <Stack
                    direction="row"
                    spacing={1}
                    sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}
                  >
                    <CircularProgress size={16} />
                    <Typography variant="caption" color="text.secondary">
                      Recherche dans les guides et sources…
                    </Typography>
                    <AssistantStopButton onStop={ask.cancel} />
                  </Stack>
                )}
                <div ref={endRef} />
              </Stack>
            )}
          </Box>

          <Stack
            direction="row"
            spacing={1}
            sx={{ p: 1.5, borderTop: "1px solid", borderColor: "divider" }}
          >
            <TextField
              fullWidth
              size="small"
              placeholder="Posez votre question…"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  send();
                }
              }}
              disabled={!organizationId || ask.isPending || historyLoading}
            />
            <IconButton
              color="primary"
              aria-label="Envoyer la question"
              onClick={send}
              disabled={
                !question.trim() ||
                !organizationId ||
                ask.isPending ||
                historyLoading
              }
            >
              <SendRounded />
            </IconButton>
          </Stack>
        </Paper>
      )}

      <Tooltip
        title={
          open ? "Fermer l’Assistant Fiscora" : "Ouvrir l’Assistant Fiscora"
        }
      >
        <Fab
          color="primary"
          aria-label={
            open ? "Fermer l’Assistant Fiscora" : "Ouvrir l’Assistant Fiscora"
          }
          onClick={() => setOpen((current) => !current)}
          sx={{
            position: "fixed",
            zIndex: 1351,
            insetInlineEnd: { xs: 16, sm: 24 },
            bottom: launcherBottom,
            boxShadow: 8,
          }}
        >
          {open ? <CloseRounded /> : <SmartToyOutlined />}
        </Fab>
      </Tooltip>
    </>
  );
}
