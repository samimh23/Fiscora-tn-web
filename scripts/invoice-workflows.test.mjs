import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";
import assert from "node:assert/strict";
import ts from "typescript";

const source = readFileSync(
  new URL(
    "../src/features/commercial/invoice-extraction-seed.ts",
    import.meta.url,
  ),
  "utf8",
);
const code = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const context = { module: { exports: {} }, exports: {} };
context.exports = context.module.exports;
vm.runInNewContext(code, context);
const { invoiceSeedFromExtraction, calculateInvoiceDraftLines } =
  context.module.exports;
const accounts = [
  {
    id: "goods",
    code: "607",
    name: "Achats",
    isActive: true,
    allowsPosting: true,
  },
  {
    id: "services",
    code: "604",
    name: "Services",
    isActive: true,
    allowsPosting: true,
  },
  {
    id: "fodec",
    code: "4371",
    name: "FODEC",
    isActive: true,
    allowsPosting: true,
  },
  {
    id: "excise",
    code: "43668",
    name: "Consommation",
    isActive: true,
    allowsPosting: true,
  },
];

test("AI FODEC keeps its own rate and account, never excise", () => {
  const seed = invoiceSeedFromExtraction(
    {
      subtotal_excl_tax: "100.000",
      fodec_amount: "1.000",
      tax_amount: "19.190",
      line_items: [
        {
          description: "Produit",
          quantity: "1",
          unit_price: "100.000",
          unit_price_basis: "HT",
          tax_rate: "19",
          item_nature: "BIENS",
        },
      ],
    },
    "doc",
    [],
    accounts,
    [],
  );
  assert.equal(seed.lines[0].fodecRate, "0.01000");
  assert.equal(seed.lines[0].exciseRate, "");
  assert.equal(seed.fodecAccountId, "fodec");
  const totals = calculateInvoiceDraftLines(seed.lines);
  assert.equal(totals.net, 100);
  assert.equal(totals.fodec, 1);
  assert.equal(totals.excise, 0);
  assert.equal(totals.vat, 19.19);
  assert.match(seed.extractionNotice, /Vérifiez les lignes/);
});
test("a mixed invoice proposes a service account for a service line", () => {
  const seed = invoiceSeedFromExtraction(
    {
      invoice_nature: "MIXTE",
      line_items: [
        {
          item_nature: "BIENS",
          unit_price: "10",
          quantity: "1",
          tax_rate: "19",
        },
        {
          item_nature: "SERVICES",
          unit_price: "20",
          quantity: "1",
          tax_rate: "19",
        },
      ],
    },
    "doc",
    [],
    accounts,
    [],
  );
  assert.equal(seed.nature, "MIXTE");
  assert.equal(seed.lines[0].accountId, "goods");
  assert.equal(seed.lines[1].accountId, "services");
});
test("draft calculation agrees with separate FODEC and excise VAT base", () => {
  const totals = calculateInvoiceDraftLines([
    {
      quantity: "1",
      unitPrice: "100",
      discountRate: "0",
      exciseRate: "0.1",
      fodecRate: "0.01",
      vatRate: "0.19",
    },
  ]);
  assert.equal(totals.net + totals.excise + totals.fodec + totals.vat, 132.09);
});
test("an absent dedicated FODEC account needs a human selection", () => {
  const seed = invoiceSeedFromExtraction(
    { subtotal_excl_tax: "100", fodec_amount: "1" },
    "doc",
    [],
    accounts.filter((a) => a.id !== "fodec"),
    [],
  );
  assert.equal(seed.fodecAccountId, undefined);
});

const saleAccounts = [
  ...accounts,
  {
    id: "sales-services",
    code: "705",
    name: "Prestations",
    isActive: true,
    allowsPosting: true,
  },
  {
    id: "customers",
    code: "411",
    name: "Clients",
    isActive: true,
    allowsPosting: true,
  },
];
const darYasmine = {
  document_type: "invoice",
  invoice_nature: "SERVICES",
  supplier: { name: "SAFRAN CONSEIL SARL", tax_id: "9990417K/A/M/000" },
  customer: { name: "HÔTEL DAR YASMINE SA", tax_id: "9990634H/A/M/000" },
  document_number: "SC-2026-041",
  issue_date: "2026-11-10",
  due_date: "2026-11-25",
  line_items: [
    {
      description: "Mission de conseil",
      quantity: "4",
      unit_price: "500",
      tax_rate: "19",
      item_nature: "SERVICES",
    },
  ],
};
const safran = {
  taxIdentifier: "9990417K/A/M/000",
  names: ["SAFRAN CONSEIL SARL", null],
};

test("an invoice where the client file is the seller is prepared as a sale", () => {
  const seed = invoiceSeedFromExtraction(
    darYasmine,
    "doc",
    [],
    saleAccounts,
    [],
    undefined,
    safran,
  );
  assert.equal(seed.type, "VENTE");
  assert.equal(seed.thirdPartyName, "HÔTEL DAR YASMINE SA");
  assert.equal(seed.thirdPartyTaxIdentifier, "9990634H/A/M/000");
  assert.equal(seed.lines[0].accountId, "sales-services");
  assert.equal(seed.thirdPartyAccountId, "customers");
});

test("the tax ID side wins over a wrong upload category", () => {
  const seed = invoiceSeedFromExtraction(
    darYasmine,
    "doc",
    [],
    saleAccounts,
    [],
    undefined,
    safran,
    "ACHAT",
  );
  assert.equal(seed.type, "VENTE");
});

test("an invoice where the client file is the buyer is prepared as a purchase", () => {
  const seed = invoiceSeedFromExtraction(
    {
      ...darYasmine,
      supplier: { name: "TUNNET TELECOM SA", tax_id: "9990388W/A/M/000" },
      customer: { name: "SAFRAN CONSEIL SARL", tax_id: "9990417 K A M 000" },
    },
    "doc",
    [],
    saleAccounts,
    [],
    undefined,
    safran,
    "VENTE",
  );
  assert.equal(seed.type, "ACHAT");
  assert.equal(seed.thirdPartyName, "TUNNET TELECOM SA");
});

test("without a tax ID match the upload category decides", () => {
  const seed = invoiceSeedFromExtraction(
    { ...darYasmine, supplier: {}, customer: { name: "HÔTEL DAR YASMINE SA" } },
    "doc",
    [],
    saleAccounts,
    [],
    undefined,
    safran,
    "VENTE",
  );
  assert.equal(seed.type, "VENTE");
});

test("the printed due date is kept, from its slot or an Échéance line", () => {
  assert.equal(
    invoiceSeedFromExtraction(darYasmine, "doc", [], saleAccounts, []).dueDate,
    "2026-11-25",
  );
  const fromExtra = invoiceSeedFromExtraction(
    {
      ...darYasmine,
      due_date: undefined,
      additional_fields: [{ label: "Date d'échéance", value: "19/11/2026" }],
    },
    "doc",
    [],
    saleAccounts,
    [],
  );
  assert.equal(fromExtra.dueDate, "2026-11-19");
  const none = invoiceSeedFromExtraction(
    { ...darYasmine, due_date: "à réception" },
    "doc",
    [],
    saleAccounts,
    [],
  );
  assert.equal(none.dueDate, undefined);
});
