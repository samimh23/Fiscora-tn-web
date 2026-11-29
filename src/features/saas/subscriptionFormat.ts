import type { SaasPlan, SaasSubscriptionInvoice } from "../../types/api";

/** Number and date formats follow the interface language; texts stay French and are translated by the i18n layer. */
export const localeFor = (language: string) =>
  language === "en" ? "en-GB" : "fr-TN";

export const formatTnd = (language: string, value: number) =>
  new Intl.NumberFormat(localeFor(language), {
    style: "currency",
    currency: "TND",
    minimumFractionDigits: 3,
  }).format(value);

export const formatDate = (
  language: string,
  value: string | null,
  dateStyle: "medium" | "long" = "medium",
) =>
  value
    ? new Intl.DateTimeFormat(localeFor(language), { dateStyle }).format(
        new Date(value),
      )
    : "—";

export const perPeriod = (language: string, annual: boolean) =>
  language === "en"
    ? annual
      ? "/ year"
      : "/ month"
    : annual
      ? "/ an"
      : "/ mois";

export const planCaption = (
  language: string,
  plan: Pick<SaasPlan, "maxCollaborators" | "maxActiveDossiers">,
) =>
  language === "en"
    ? `${plan.maxCollaborators} collaborators · ${plan.maxActiveDossiers} client files`
    : `${plan.maxCollaborators} collaborateurs · ${plan.maxActiveDossiers} dossiers`;

export const invoiceStatusLabels: Record<
  SaasSubscriptionInvoice["status"],
  string
> = {
  BROUILLON: "Brouillon",
  A_PAYER: "À payer",
  PAYEE: "Payée",
  ANNULEE: "Annulée",
};

/** Stripe Checkout payments keep their session id (cs_…) as reference. */
export const isOnlinePayment = (invoice: SaasSubscriptionInvoice) =>
  Boolean(invoice.paymentReference?.startsWith("cs_"));

export const paymentMethodLabel = (invoice: SaasSubscriptionInvoice) =>
  !invoice.paidAtUtc
    ? "—"
    : isOnlinePayment(invoice)
      ? "Carte bancaire (Stripe)"
      : "Paiement enregistré";
