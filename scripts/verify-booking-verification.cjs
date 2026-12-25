/* eslint-disable @typescript-eslint/no-require-imports -- Shared isolated loader; npm/build also run the financial gate. */
require("./register-zingara-tests.cjs");
require("../src/lib/bookingVerification.test.ts");
require("../src/lib/scamEvidence.test.ts");
require("../src/lib/verificationPresentation.test.ts");
require("../src/lib/bookingVerification.integration.test.cjs");
require("../src/lib/verificationManagement.integration.test.cjs");
require("../src/lib/email/staffEmailNotifications.test.ts");
