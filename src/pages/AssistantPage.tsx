import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Alert,
  Avatar,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  IconButton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import {
  AutoAwesomeOutlined,
  ContentCopyRounded,
  DescriptionOutlined,
  RestartAltRounded,
  SendRounded,
  ShieldOutlined,
  SyncRounded,
  LaunchRounded,
} from "@mui/icons-material";
import { useLocation, useNavigate } from "react-router-dom";
import { api, ApiError } from "../api/client";
import { useAuth } from "../auth/AuthContext";
import { PageHeader } from "../components/PageHeader";
import { DossierSelector } from "../components/WorkspaceTools";
import { useDossierSelection } from "../hooks/useDossierSelection";
import { useAssistantRequest } from "../features/assistant/useAssistantRequest";
import {
  AssistantAnswerDetails,
  AssistantRequestStatus,
  AssistantStopButton,
} from "../features/assistant/AssistantAnswerDetails";
import { AnswerText } from "../features/assistant/AnswerText";
import {
  answerTopic,
  fallbackSuggestions,
  followUpSuggestions,
} from "../features/assistant/suggestions";
import { useLanguage } from "../i18n/LanguageContext";
import {
  conversationStorageKey,
  fetchAssistantHistory,
  fetchAssistantSuggestions,
  readConversationStartedAt,
  startNewConversation,
  turnsToMessages,
  type AssistantAction,
  type AssistantCitation,
  type AssistantHistoryCursor,
  type AssistantMessage,
} from "../features/assistant/history";

interface AssistantAnswer {
  id: string;
  answer: string;
  citations: AssistantCitation[];
  model: string;
  actions?: AssistantAction[];
  scope?: string;
}

interface AssistantIndexStatus {
  pending: number;
  processing: number;
  failed: number;
  indexed: number;
  structuredInvoices?: number;
  lastProcessedAtUtc: string | null;
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof ApiError ? error.message : fallback;
}

export function AssistantPage() {
  const { organization, session } = useAuth();
  const organizationId = organization?.id ?? "";
  const location = useLocation();
  const navigate = useNavigate();
  const { language } = useLanguage();
  const [dossierId, setDossierId] = useDossierSelection();
  const [question, setQuestion] = useState("");
  const [error, setError] = useState("");
  const [indexStatus, setIndexStatus] = useState("");
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyCursor, setHistoryCursor] =
    useState<AssistantHistoryCursor | null>(null);
  const [conversationStartedAt, setConversationStartedAt] = useState("");
  const [copiedMessageId, setCopiedMessageId] = useState("");
  const conversationEndRef = useRef<HTMLDivElement | null>(null);
  const endpoint = `/api/organizations/${organizationId}/dossiers/${dossierId}/assistant`;
  const conversationKey = conversationStorageKey(
    organizationId,
    dossierId,
    session?.user.id ?? "anonymous",
  );
  const historyEpoch = useRef(0);

  useEffect(() => {
    const epoch = ++historyEpoch.current;
    setMessages([]);
    setQuestion("");
    setError("");
    setIndexStatus("");
    setHistoryCursor(null);
    const startedAt = dossierId
      ? readConversationStartedAt(conversationKey)
      : "";
    setConversationStartedAt(startedAt);
    if (!organizationId || !dossierId) {
      setHistoryLoading(false);
      return;
    }
    let active = true;
    setHistoryLoading(true);
    fetchAssistantHistory(organizationId, dossierId, startedAt)
      .then((page) => {
        if (!active || epoch !== historyEpoch.current) return;
        setMessages(turnsToMessages(page.items));
        setHistoryCursor(page.nextCursor);
      })
      .catch((reason) => {
        if (active && epoch === historyEpoch.current) {
          setError(
            errorMessage(reason, "Impossible de charger la conversation."),
          );
        }
      })
      .finally(() => {
        if (active && epoch === historyEpoch.current) setHistoryLoading(false);
      });
    return () => {
      active = false;
    };
  }, [conversationKey, dossierId, organizationId]);

  const automaticIndex = useQuery({
    queryKey: ["assistant-index-status", organizationId, dossierId],
    queryFn: () => api.get<AssistantIndexStatus>(`${endpoint}/index-status`),
    enabled: Boolean(organizationId && dossierId),
    refetchInterval: (query) => {
      const status = query.state.data;
      return status && status.pending + status.processing > 0 ? 5_000 : 30_000;
    },
  });

  // Built from the open file's own data and written in the interface language.
  const suggestions = useQuery({
    queryKey: ["assistant-suggestions", organizationId, dossierId, language],
    queryFn: () =>
      fetchAssistantSuggestions(organizationId, dossierId, language),
    enabled: Boolean(organizationId),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const fileSuggestions = suggestions.data ?? [];
  const starters = fileSuggestions.length
    ? fileSuggestions.slice(0, 5)
    : suggestions.isPending
      ? []
      : fallbackSuggestions;
  const lastMessage = messages[messages.length - 1];
  const followUps =
    lastMessage?.role === "assistant"
      ? followUpSuggestions(
          fileSuggestions,
          messages
            .filter((message) => message.role === "user")
            .map((message) => message.text),
          answerTopic(lastMessage),
        )
      : [];

  const reindex = useMutation({
    mutationFn: () =>
      api.post<{ documentsIndexed: number; chunksIndexed: number }>(
        `${endpoint}/reindex`,
      ),
    onSuccess: (result) => {
      setError("");
      setIndexStatus(
        `${result.documentsIndexed} document(s) validé(s), ${result.chunksIndexed} source(s) prête(s).`,
      );
      void automaticIndex.refetch();
    },
    onError: (reason) => {
      setIndexStatus("");
      setError(
        errorMessage(reason, "Impossible d’actualiser les sources du dossier."),
      );
    },
  });

  const ask = useAssistantRequest<
    AssistantAnswer,
    { text: string; messageId: string }
  >({
    scope: `${conversationKey}:${conversationStartedAt}`,
    request: ({ text }, signal) =>
      api.post<AssistantAnswer>(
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
      const message = errorMessage(
        reason,
        "L’assistant n’a pas pu répondre. Réessayez dans un instant.",
      );
      setMessages((current) =>
        current.map((item) =>
          item.id === request.messageId
            ? { ...item, status: "failed", error: message }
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

  useEffect(() => {
    conversationEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, ask.isPending]);

  const send = (text = question) => {
    const clean = text.trim();
    if (!clean || !organizationId || ask.isPending || historyLoading) return;
    setError("");
    const messageId = `user-${crypto.randomUUID()}`;
    setMessages((current) => [
      ...current,
      { id: messageId, role: "user", text: clean },
    ]);
    setQuestion("");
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
      if (epoch === historyEpoch.current)
        setError(errorMessage(reason, "Impossible de charger les messages."));
    } finally {
      if (epoch === historyEpoch.current) setHistoryLoading(false);
    }
  };

  const copyAnswer = async (message: AssistantMessage) => {
    await navigator.clipboard.writeText(message.text);
    setCopiedMessageId(message.id);
    window.setTimeout(() => setCopiedMessageId(""), 1500);
  };

  return (
    <>
      <PageHeader
        eyebrow="Dossier client"
        title="Assistant Fiscora"
        description="Interrogez les documents, les soldes clients/fournisseurs, les factures et règlements ou les états financiers du dossier. Consultation en lecture seule, avec sources."
        action={<DossierSelector value={dossierId} onChange={setDossierId} />}
      />

      <Stack
        direction="row"
        sx={{ mb: 2, gap: 1, alignItems: "center", flexWrap: "wrap" }}
      >
        <Chip
          icon={<ShieldOutlined />}
          label="Accès limité à vos permissions"
          color="success"
          variant="outlined"
        />
        <Chip label="Réponses avec citations" variant="outlined" />
        <Chip label="Guide contextuel des pages" variant="outlined" />
        <Box sx={{ flex: 1 }} />
        {messages.length > 0 && (
          <Button
            size="small"
            color="inherit"
            startIcon={<RestartAltRounded />}
            onClick={() => {
              ask.reset();
              historyEpoch.current++;
              setHistoryLoading(false);
              const startedAt = startNewConversation(conversationKey);
              setConversationStartedAt(startedAt);
              setMessages([]);
              setQuestion("");
              setHistoryCursor(null);
              setError("");
            }}
          >
            Nouvelle conversation
          </Button>
        )}
      </Stack>

      {!dossierId && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Le guide Fiscora reste disponible. Choisissez un dossier uniquement
          pour interroger ses pièces comptables validées.
        </Alert>
      )}
      {error && (
        <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError("")}>
          {error}
        </Alert>
      )}

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "1fr", lg: "minmax(0,1fr) 320px" },
          gap: 2,
          alignItems: "start",
        }}
      >
        <Card>
          <CardContent sx={{ p: 0, "&:last-child": { pb: 0 } }}>
            <Box
              aria-live="polite"
              sx={{
                minHeight: 430,
                maxHeight: "calc(100vh - 360px)",
                overflowY: "auto",
                p: { xs: 2, sm: 2.5 },
              }}
            >
              {!messages.length ? (
                <Stack
                  spacing={2.5}
                  sx={{
                    minHeight: 370,
                    textAlign: "center",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Avatar
                    sx={{
                      width: 48,
                      height: 48,
                      bgcolor: "primary.light",
                      color: "primary.dark",
                    }}
                  >
                    <AutoAwesomeOutlined />
                  </Avatar>
                  <Box>
                    <Typography variant="h3">
                      Commencez par une question
                    </Typography>
                    <Typography
                      variant="body2"
                      color="text.secondary"
                      sx={{ mt: 0.5, maxWidth: 540 }}
                    >
                      Posez une question sur la page ou une procédure Fiscora.
                      Avec un dossier sélectionné, vous pouvez aussi interroger
                      ses pièces validées et ses factures métier. L’assistant
                      n’exécute aucune action.
                    </Typography>
                  </Box>
                  <Stack
                    direction="row"
                    sx={{ gap: 1, flexWrap: "wrap", justifyContent: "center" }}
                  >
                    {starters.map((suggestion) => (
                      <Chip
                        key={suggestion.question}
                        label={suggestion.question}
                        variant="outlined"
                        onClick={() => send(suggestion.question)}
                        disabled={
                          !organizationId || ask.isPending || historyLoading
                        }
                        sx={{ height: "auto", py: 0.5, maxWidth: "100%" }}
                      />
                    ))}
                  </Stack>
                </Stack>
              ) : (
                <Stack spacing={2}>
                  {historyCursor && (
                    <Button
                      size="small"
                      color="inherit"
                      onClick={() => void loadOlder()}
                      disabled={historyLoading}
                      sx={{ alignSelf: "center" }}
                    >
                      {historyLoading
                        ? "Chargement…"
                        : "Charger les messages précédents"}
                    </Button>
                  )}
                  {messages.map((message) => (
                    <Box
                      key={message.id}
                      sx={{
                        display: "flex",
                        justifyContent:
                          message.role === "user" ? "flex-end" : "flex-start",
                      }}
                    >
                      <Box
                        sx={{
                          maxWidth: { xs: "92%", sm: "78%" },
                          bgcolor:
                            message.role === "user"
                              ? "primary.main"
                              : "grey.50",
                          color:
                            message.role === "user"
                              ? "primary.contrastText"
                              : "text.primary",
                          border: "1px solid",
                          borderColor:
                            message.role === "user"
                              ? "primary.main"
                              : "divider",
                          borderRadius: 2,
                          px: 2,
                          py: 1.5,
                        }}
                      >
                        {message.role === "assistant" ? (
                          <Typography component="div">
                            <AnswerText
                              text={message.text}
                              citations={message.citations}
                            />
                          </Typography>
                        ) : (
                          <Typography sx={{ whiteSpace: "pre-wrap" }}>
                            {message.text}
                          </Typography>
                        )}
                        {message.role === "assistant" && (
                          <AssistantAnswerDetails
                            message={message}
                            organizationId={organizationId}
                            dossierId={dossierId}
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
                                icon={<LaunchRounded />}
                                label={action.label}
                                color="primary"
                                variant="outlined"
                                onClick={() => navigate(action.path)}
                                sx={{ bgcolor: "background.paper" }}
                              />
                            ))}
                          </Stack>
                        ) : null}
                        {message.role === "assistant" && (
                          <Tooltip
                            title={
                              copiedMessageId === message.id
                                ? "Réponse copiée"
                                : "Copier la réponse"
                            }
                          >
                            <IconButton
                              size="small"
                              aria-label="Copier la réponse"
                              onClick={() => void copyAnswer(message)}
                              sx={{ mt: 1, ml: -0.5 }}
                            >
                              <ContentCopyRounded fontSize="inherit" />
                            </IconButton>
                          </Tooltip>
                        )}
                      </Box>
                    </Box>
                  ))}
                  {!ask.isPending && followUps.length > 0 && (
                    <Box aria-label="Questions suggérées" role="group">
                      <Typography
                        variant="caption"
                        color="text.secondary"
                        sx={{ display: "block", mb: 0.75 }}
                      >
                        Questions suggérées
                      </Typography>
                      <Stack
                        direction="row"
                        sx={{ gap: 0.75, flexWrap: "wrap" }}
                      >
                        {followUps.map((suggestion) => (
                          <Chip
                            key={suggestion.question}
                            icon={<AutoAwesomeOutlined />}
                            label={suggestion.question}
                            variant="outlined"
                            size="small"
                            onClick={() => send(suggestion.question)}
                            disabled={!organizationId || historyLoading}
                            sx={{
                              height: "auto",
                              py: 0.5,
                              maxWidth: "100%",
                              bgcolor: "background.paper",
                              "& .MuiChip-label": { whiteSpace: "normal" },
                            }}
                          />
                        ))}
                      </Stack>
                    </Box>
                  )}
                  {ask.isPending && (
                    <Stack
                      direction="row"
                      spacing={1}
                      sx={{ alignItems: "center", flexWrap: "wrap", gap: 1 }}
                    >
                      <CircularProgress size={18} />
                      <Typography variant="body2" color="text.secondary">
                        Consultation des guides et données du dossier…
                      </Typography>
                      <AssistantStopButton onStop={ask.cancel} />
                    </Stack>
                  )}
                  <div ref={conversationEndRef} />
                </Stack>
              )}
            </Box>
            <Divider />
            <Stack
              direction={{ xs: "column", sm: "row" }}
              spacing={1.25}
              sx={{ p: 2, alignItems: "flex-end" }}
            >
              <TextField
                fullWidth
                multiline
                minRows={2}
                maxRows={5}
                label="Votre question"
                placeholder="Ex. Quel est le total TTC des factures de septembre ?"
                value={question}
                onChange={(event) => setQuestion(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    send();
                  }
                }}
                disabled={!organizationId || ask.isPending || historyLoading}
                helperText="Entrée pour envoyer · Maj + Entrée pour une nouvelle ligne"
              />
              <Button
                variant="contained"
                endIcon={
                  ask.isPending ? (
                    <CircularProgress size={16} />
                  ) : (
                    <SendRounded />
                  )
                }
                onClick={() => send()}
                disabled={
                  !question.trim() ||
                  !organizationId ||
                  ask.isPending ||
                  historyLoading
                }
                sx={{ minWidth: 120, mb: { sm: 3 } }}
              >
                Envoyer
              </Button>
            </Stack>
          </CardContent>
        </Card>

        <Stack spacing={2}>
          <Card>
            <CardContent>
              <Stack spacing={1.5}>
                <Stack
                  direction="row"
                  spacing={1}
                  sx={{ alignItems: "center" }}
                >
                  <DescriptionOutlined color="primary" />
                  <Typography variant="h4">Sources du dossier</Typography>
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  Les extractions validées sont indexées automatiquement. Les
                  totaux utilisent les factures validées ou comptabilisées. Les
                  soldes, règlements et résumés financiers sont lus directement
                  selon vos permissions. Les brouillons et annulations sont
                  explicitement identifiés dans l’historique détaillé et exclus
                  des soldes comptabilisés.
                </Typography>
                {automaticIndex.data && (
                  <Alert severity="success">
                    {automaticIndex.data.indexed} document(s) indexé(s),{" "}
                    {automaticIndex.data.structuredInvoices ?? 0} facture(s)
                    structurée(s) disponible(s).
                  </Alert>
                )}
                {indexStatus && <Alert severity="success">{indexStatus}</Alert>}
                {automaticIndex.data &&
                  automaticIndex.data.pending + automaticIndex.data.processing >
                    0 && (
                    <Alert severity="info">
                      Mise à jour automatique en cours pour{" "}
                      {automaticIndex.data.pending +
                        automaticIndex.data.processing}{" "}
                      document(s).
                    </Alert>
                  )}
                {automaticIndex.data && automaticIndex.data.failed > 0 && (
                  <Alert severity="warning">
                    {automaticIndex.data.failed} document(s) n’ont pas pu être
                    indexés automatiquement. Vous pouvez reconstruire l’index.
                  </Alert>
                )}
                <Button
                  variant="outlined"
                  startIcon={
                    reindex.isPending ? (
                      <CircularProgress size={16} />
                    ) : (
                      <SyncRounded />
                    )
                  }
                  onClick={() => reindex.mutate()}
                  disabled={!dossierId || reindex.isPending}
                >
                  Reconstruire l’index
                </Button>
              </Stack>
            </CardContent>
          </Card>
          <Card>
            <CardContent>
              <Stack spacing={1.25}>
                <Stack
                  direction="row"
                  spacing={1}
                  sx={{ alignItems: "center" }}
                >
                  <ShieldOutlined color="primary" />
                  <Typography variant="h4">Cadre de confiance</Typography>
                </Stack>
                <Typography variant="body2" color="text.secondary">
                  Accès limité au dossier sélectionné, sources citées et
                  historique conservé pour audit.
                </Typography>
                <Typography variant="caption" color="text.secondary">
                  Vérifiez toujours les pièces originales avant une décision
                  comptable, fiscale ou sociale.
                </Typography>
              </Stack>
            </CardContent>
          </Card>
        </Stack>
      </Box>
    </>
  );
}
