import { useState } from "react";
import {
  Alert,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  TextField,
  Typography,
} from "@mui/material";
import { downloadApiFile } from "../../api/client";

type Props = {
  organizationId: string;
  dossierId: string;
  invoice: { id: string; number: string } | null;
  onClose: () => void;
};

/**
 * Signs a sales invoice in TEIF with the company certificate. The certificate
 * and its password are sent for this signature only and are not stored.
 */
export function TeifSignDialog({
  organizationId,
  dossierId,
  invoice,
  onClose,
}: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const close = () => {
    setFile(null);
    setPassword("");
    setError("");
    setBusy(false);
    onClose();
  };

  const submit = async () => {
    if (!invoice || !file) return;
    setBusy(true);
    setError("");
    const body = new FormData();
    body.append("certificate", file);
    body.append("password", password);
    try {
      await downloadApiFile(
        `/api/organizations/${organizationId}/dossiers/${dossierId}/business-invoices/${invoice.id}/teif/signed`,
        `teif-signe-${invoice.number.replace(/[^\w.-]+/g, "_")}.xml`,
        { method: "POST", body },
      );
      close();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Impossible de signer la facture.",
      );
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={!!invoice}
      onClose={busy ? undefined : close}
      fullWidth
      maxWidth="sm"
    >
      <DialogTitle>Signer la facture au format TEIF</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Alert severity="info">
            Le certificat et son mot de passe servent uniquement à cette
            signature : Fiscora ne les conserve pas.
          </Alert>
          <Typography variant="body2" color="text.secondary">
            El Fatoora accepte uniquement les certificats délivrés à
            l’entreprise par TunTrust (ANCE). Les certificats sur clé USB ou
            DigiGO ne peuvent pas être utilisés ici.
          </Typography>
          <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
            <Button variant="outlined" component="label" disabled={busy}>
              Choisir le certificat
              <input
                hidden
                type="file"
                accept=".p12,.pfx,application/x-pkcs12"
                onChange={(event) => setFile(event.target.files?.[0] ?? null)}
              />
            </Button>
            <Typography variant="body2" color="text.secondary" noWrap>
              {file ? file.name : "Certificat de signature (.p12 ou .pfx)"}
            </Typography>
          </Stack>
          <TextField
            label="Mot de passe du certificat"
            type="password"
            autoComplete="off"
            value={password}
            disabled={busy}
            onChange={(event) => setPassword(event.target.value)}
          />
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={close} disabled={busy}>
          Annuler
        </Button>
        <Button
          variant="contained"
          onClick={submit}
          disabled={!file || busy}
          startIcon={busy ? <CircularProgress size={16} /> : undefined}
        >
          Signer et télécharger
        </Button>
      </DialogActions>
    </Dialog>
  );
}
