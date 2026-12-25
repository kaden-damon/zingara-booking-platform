/* eslint-disable @typescript-eslint/no-require-imports -- Isolated CommonJS test-loader hook; not shipped to browsers or servers. */
const fs = require("node:fs");
const { pathToFileURL } = require("node:url");
const ts = require("typescript");
const path = require("node:path");

// Execute isolated TypeScript regressions using the existing compiler dependency.
require.extensions[".ts"] = (module, filename) => {
  const result = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    fileName: filename,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    transformers: { before: [context => {
      const visit = node => ts.isStringLiteral(node) && node.text.startsWith("@/")
        ? ts.factory.createStringLiteral(path.resolve(__dirname, "../src", node.text.slice(2)))
        : ts.isPropertyAccessExpression(node) && node.name.text === "url" &&
        ts.isMetaProperty(node.expression)
        ? ts.factory.createStringLiteral(pathToFileURL(filename).href)
        : ts.visitEachChild(node, visit, context);
      return source => ts.visitNode(source, visit);
    }] },
  });
  module._compile(result.outputText, filename);
};

for (const file of [
  "operationalFinancialReporting", "bookingOperationalAuthority", "guestReductionPolicy", "addedGuestFinancials",
  "corporateFunctionBriefFinancials", "boxOfficeFinancialReport", "unpaidBookingBreakdown",
  "bookingFinancialDocumentFeature", "bookingFeeFinancialIntegrity", "xero/bookingInvoice",
  "guestDepositPaymentLink",
  "standardPaymentPolicy",
  "bookingVerificationPayments",
]) require(`../src/lib/${file}.test.ts`);
require("../src/lib/payfast/credentialTransition.test.ts");
require("../src/lib/payfast/credentialTransition.integration.test.cjs");
require("../src/lib/payfast/receiptRecovery.test.ts");
require("../src/lib/workflows/nyePreShowReminder.test.ts");
require("../src/lib/adminBookingFilterParity.test.ts");
require("../src/lib/adminBookingFilterRoute.test.ts");
