# PayFast Payment And Fulfilment Investigation

## 21 December 2026 - Preparation-Only Closeout Instruction

STATUS: AUTHORISED APPLICATION RELEASE IN PROGRESS / NO ACTIVATION TONIGHT

The latest owner instruction supersedes the conditional activation steps below.
Complete the current implementation, verification and authorised release, then
stop. Both maintenance modes must remain OFF, the 60-second monitor UNARMED,
normal bookings operational and all PayFast credentials/bindings unchanged.
No activation notice, scheduled follow-up or credential generation is authorised.

Resume on 22 December evening with fresh payment-readiness checks and a newly
verified Production offsite backup before arming anything. Recheck current
notifications, pending preparations, provider evidence, locks, active payment
windows, real session activity, live release and configuration. Existing dated
snapshots and the earlier verified R2 backup must not substitute for fresh checks.
The 60-minute fallback window starts only at verified future maintenance activation.

Final affected-workflow cohort: 269/269 passed; mandatory financial/recovery gate:
170/170. The local Production build, TypeScript and scoped ESLint passed (two
pre-existing unused-variable warnings); Admin bundle sizes remain unchanged.
Release and final OFF-state verification are recorded below once completed.

Final review found and corrected the legacy no-checkout-ID continuation after
financial commit but failed ticket issuance. Recovery first checks the exact
existing provider-bound payment; only otherwise may it use one unique pending
pre-cutover attempt. Both venues now have a regression for that post-commit
failure and subsequent one-ticket recovery without another payment. The fixture
transport honours query filters; old-key recovery retains the NEW current binding
so it genuinely exercises bounded previous-key validation. A TypeScript nullable
client capture was corrected and the exact final build passed before release.

Pre-release read-only checks at 21:31-21:32 UTC confirm revision 3, both modes OFF,
null activation timestamps, and no temporary monitor process. Vercel metadata
shows original Merchant ID/Key/Passphrase secret timestamps unchanged and no
CURRENT/cutoff/expiry variables. No settings were written.

Recovery limitations remain explicit: old receipts without an original retained
body, ambiguous legacy attempts and provider-rejected evidence are not credited.
There is no guarantee of a provider retry, bank settlement or provider acceptance
after rotation. Retained originals can be rechecked through the protected existing
workflow; unsupported cases require authoritative provider evidence and existing
audited reconciliation. No actual historical replay or financial amendment run.

## 21 December 2026 - Permanent Delayed-ITN Correction

STATUS: IMPLEMENTED AND VERIFIED LOCALLY; AUTHORISED RELEASE IN PROGRESS; ACTIVATION ON HOLD

### Smallest Reused Correction

- ExistingITNroute/record_payfast_itn_receipt/mark_payfast_itn_receipt,
  confirm_payfast_payment_core_v2,persistedbooking/paymentreload,ensureTicket,
  payment-emailclaims,late-capacityguards and deferredcommunications retained.
  No financialSQL/migration/capacity/permissions/UIchange.
- Privateexistingreceiptevidence nowstores exactoriginalformbody for hash-bound
  recovery. Credential-bearingkeys,duplicatekeys and bodiesover64KiB are not
  retained forautomatedrecovery;ordinaryprocessing stillrequiresallvalidations.
  ExistingRLS/service-onlyaccess remains,no publicpayloadreader/raw logging.
- AuthenticatedJSON POST /api/admin/payfast-reconciliation:
  {action:"recover-itn",receiptId:"UUID"}. Existingreconcilepermissionchecked
  beforedispatch and helper independentlyrequiresactiveprofile/userbinding and
  samevenue(allvenueapproval honoured). Originalreceipt/booking/provideridentity,
  rawhash andstoredIP only;bodycannotreplaceamounts. Auditsactualrequestactor,
  then invokesexistingITNPOST withallchecks andsameatomic/ticketworkflow.
- Signaturefailures nowdurableretryable503,not unrecoverable200. Independent
  providerINVALID/unavailable staysuncredited/recoverable503. Incorrectsource/
  merchant/amount remainblocked. No provider retry is required becauseauthorised
  recovery can explicitlyre-evaluate retainedoriginals. No historicalbackfill run.

### Scoped Two-Passphrase Handling Without Extracting Secrets

- getPayFastConfig uses PAYFAST_CURRENT_PASSPHRASE when present,elselegacy
  PAYFAST_PASSPHRASE. BlankCURRENT failsconfigurationclosed. Alloutboundcheckout/
  API integrations use sharedconfiguration;no oldkeyoutboundfallback.
- Keep existinglegacysealedpassphrase intact;newcurrentpassphrase is entered
  separately asProductionSecret onlywhenKadenisready. This avoidsreading/copying
  orrenaming Vercelwrite-onlysecrets. Vercelcurrentdocs prohibitSecretrename/read:
  https://vercel.com/docs/environment-variables/sensitive-environment-variables
  Read-onlymetadata verifiedexistinglegacySensitive;CLIstandardauthrefresh
  restoredaccess,not a permissionsbypass. No secretvaluesprinted/storedinrecords.
- Previoussignature mayverifyonlywithnewCURRENTpresent,existinglegacyvalue,
  explicitvalid PAYFAST_ROTATION_CUTOFF_AT and
  PAYFAST_PREVIOUS_PASSPHRASE_EXPIRES_AT. No defaultwindow;ownerapproved
  60minutesfromverifiedmaintenanceactivation. Current-keynormalpath addsnoquery.
- Previousbranch binds exactbooking/checkout/precutovercreation/providerID and
  internallyconsistent positivebookedamount/gross/fee. LegacywithoutcheckoutUUID
  requiresoneuniqueprecutover pendinggrossmatch. Multiplematches,evenequalamounts,
  remainuncredited. Source/merchant/amount and PayFastserverVALID stillrequired.
  Failedproviderconfirmation cannotbeoverridden byeitherkey.
- APIhistory/query documented byPayFast independently ofmerchantdashboard:
  https://developers.payfast.co.za/api . Existingserverconfirmation itselftakes
  originalparameters/validationURL,notMerchantKey/passphrase;no assumption about
  whichkeyPayFastusesfordelayedcallbacks is needed forboundedlocalkeyvalidation.
  Do not convert a providerINVALID response into money based on an uploadedCSV.

### Regression And Safety Evidence

- Mandatoryfinancialgate nowincludes credentialTransition.test.ts,
  credentialTransition.integration.test.cjs,receiptRecovery.test.ts.168pass.
  Actual ITNhandler/signer/helper andactualprotectedrecoveryhelper compose with
  isolatedSQL/DNS/provider/notificationtransports. Bothvenues,old/newkeys,
  legacyunique/ambiguous,deadline/postcutoff,invalididentity/source/amount/provider,
  exactduplicate/changedpayloadsameproviderID,retainedold/newrecovery,
  financialcommitfollowedbyticketfailure thenrecovery:onepayment/oneticket.
- Permissions independentlytested:inactive/differentuser/no-reconcile,
  out-of-venue deniedbeforehandler/audit;tamperedhash/provideridentity denied;
  alreadyprocessed skip. No replacementmoneyinput orrealemails/networkpayment.
  ExistinginstalledSQL/providerunique guards unchanged;transporttests are not
  actualbank/provider settlementproof. Broaderexistingaffectedcohort258passed,
  exactfinalbuild/cohort evidence appended atrelease.
- Stale manualEftIntegrity assertion required directincludes(bookings:reconcile).
  Approved0dc73d40(9December)usescanAmendBookingFinancials instead. Assertionnow
  checksrealgate plus retainedreconcile/namedoperationalauthority branches;
  allbankevidence/confirmation/SQL/privacyguards unchanged. Not a newpermission.
- Safetyreview rejected initialimplicitrecoveryboundary/ambiguousmatching proposal.
  Finalhelperexplicitlycheckspermission,activeidentity,venuescope;legacyselection
  requiresuniqueness. Rejected variants notretained. No test weakened to pass.
- Build/typecheck/scopedlintpass;2pre-existingITNunused-variablewarnings unchanged.
  Bundleexactlyunchanged:raw1,310,457,gzip319,618,largest167,420bytes within
  existing1,320,000/320,000/170,000limits. No normalpathpolling/queryaddition.

### Controlled Operator Procedure And Removal

1. Release/verifyexactREADYsource/livealias. RefreshcurrentProductionbackup using
   existingR2workflow/readbackchecks. Preserve oldbackups/retention,neverrestore.
2. VerifyexistingsealedlegacyProductionpassphrase remainsSecret;do not overwrite,
   export,renameordowngrade. NewCURRENT mustnotalreadycontain an unexplainedvalue.
   ExistingMerchantID/URLs/mode unchanged;newMerchantKeywillreplaceoldonlywhenready.
3. Armexistingtemporary60secondmonitor onlyaftergates. Temporaryoperatortransport
   usesexistingatomicmaintenancesaver,verifiesboundactiveowner/SuperAdmin andpinned
   Productionproject,checks actualactivity/locks/checkout/evidencerevision. Operator
   isCodexunderexplicitownerauthority,not aforgedKadenlogin. Monitorhealthcontract
   correctedtorealplatform.activeBookingLocks;7simulationcasespass. No permanent
   automation/newstaffcontrol. ModesstayOFF untilqualifyingquietandfinalchecks.
4. VerifybothmodesON/fullscope,actualsafeinvalidcheckoutrequests503beforeproviders,
   ITNmethodavailability/source andunchangedvalidation. Refreshpending-attempt
   snapshotafteractivation toclosepreparationraces. Setnonsecretcutofftofinal
   snapshotUTC,expirytorecordedactivation+60minutes. DoNOTgeneratecredentials.
5. NotifyKadenonlyafterverifiedactivation/readiness:exactsubject
   Zingara — Maintenance Mode Activated,to kaden@kaden.co.za,actualUTC/SASTtime,
   readiness/expiry andsecurehandover. PauseforKaden. No falseactivationnotice.
6. Kaden generatesnewcredentials onlywhenready. SecureProductionentry:
   replacePAYFAST_MERCHANT_KEY;addPAYFAST_CURRENT_PASSPHRASE asSecret.
   LEAVEPAYFAST_PASSPHRASEUNCHANGED asboundedprevioussecret. No values inchat,
   arguments,logs,clipboardexports,Git orMarkdown. Redeploysameverifiedsource,
   verifynewcurrentbinding/activeboundedtransition throughsecret-freeHealthdata.
7. Reconcilecapturedattempts andretainedgenuinewindowreceipts againstauthoritative
   providerhistory onceaccessreturns. Pendingisnotpaid. Callprotectedrecover-itn
   onlyforverifiedcandidateIDs;it re-runsalloriginalvalidations/core/tickets.
   Ambiguouslegacy/missingoriginalreceipts remainmanualverifiedreconciliation,
   not guessedpayments. No bulkhistoricalreplay,auto-refundorsilentcapacitychanges.
8. Afterverifiednewoperation/reconciliation,deletelegacyPAYFAST_PASSPHRASE plus
   cutoff/expiry variables;keepCURRENT andnewMerchantKey. Deployandverifyold
   validationinactive. Review/retiretransitiondeployments throughnormalprotected
   deploymentretention;never promoteoldinvalidcredentialbindings. Expiryfails
   closedautomatically;do not extendwithoutownerauthority.
9. Reopeningexplicitownerapproval onlyafterfinancial/provider/ticketchecks.
   AnyfailureBEFOREcredentialgeneration:restorebothmodesOFF viaexistingaudited
   saver aftercheckingstate;neverleaveunnecessarymaintenance. Afterimmediate
   invalidation,correctforward withnewvalidbindings;oldkeyrollbacknotassumed.

Currentgates areverifiedlocally,notyetliveproof atthischeckpoint. No maintenance,
credentialchange,realpayment/refund orrecoveryoperation performed. Isolated
Frontend2/FloorStudio untouched. Release/backup/activationevidence appended later.

## 21 December 2026 - Mandatory Security Update Clarification And Recovery Assessment

STATUS: EVIDENCE PRESERVED; ALTERNATIVE TESTED AT VALIDATION/COMPARISON LEVEL ONLY; NO-GO

### Superseding Authority And Provider Evidence

Owner says dashboard access is unavailable until mandatory rotation and PayFast
has not confirmed delayed signing. Pre-rotation export is therefore unavailable;
owner explicitly permits recording attempts now/reconciling once access returns.
This supersedes requiring a pre-rotation dashboard export as the only path.
It does not permit weaker verification or claiming a recovery path complete.
Conditional maintenance authority applies only after a safe changeover exists.
No credential generation/invalidation is authorised automatically.

### Protected Outstanding-Attempt Snapshot

- Repeatable-read/read-only snapshot21December20:41:00.268054UTC:
  5937pendingrecords,1900positive-value,4037zero-value,allmethodplatform.
  These are locally prepared records,not5937providercharges orlivecheckouts.
  Includes archived/inactive/paidbookings and allsources so none silently dropped.
  Captures exactpayment/bookingIDs,references,created/processedtime,savedbooking/
  gross/feeamounts,providerIDs,bookingrevision/status/total/paid/balance,show/venue,
  holdexpiry plus82recent/unresolvedreceiptcheckpoints. No customercontacts,
  passphrase,merchantkey,receipt-signature orunredactedfinancialnotes exported.
- Directory local-evidence/operations/rotation-snapshots mode0700,file0600:
  pending-attempts-20261221T2041002680540000.json. Manifest latest-manifest.json.
  SHA256 f2049dcf36a383ed90873925281c4cf0323f3e5f1ead7a0b0013a97af91660dd.
  All1900positivehavegross/feevalues;88repeatedbooking/grossgroups but0groups
  disagree on savedbookingamount/fee. Multipleattempts are not multiplecharges.
- Actualinstalled partialunique indexpayments_payfast_provider_transaction_uidx
  enforces providerID uniqueness for methodpayfast/non-null IDs. Installed
  reconcile_verified_payfast_payment_atomic hash4cee86579bb9dcdb09d36c692e408234.
  No financialrecord/receipt/booking/seat/ticket/auditwrite orcallbackreplay.
  Capture again after futuremaintenanceactivation/beforecutover to include races.

### Tested Fail-Closed Contingency And Its Limits

- Existingactual ITNPOSThandler,signature/encoding/IP/servervalidationhelpers
  exercised with fictitiousold/newsecrets. Nine cases pass:four configured-vs-
  signing combinations,wrongmerchant/source/amount,providerINVALID/unavailable.
  Acceptedpath preserves exact550booking+10feefixture;duplicate processedreceipt
  skips thecoreagain. Other-keycallback isdurablyrejected200,nofinancialcredit;
  transientproviderfailure503/retryable. SQL/DNS/provider/notifications simulated;
  no realcallback/payment/customeremail. Deferrednotificationsneverexecuted.
  local-evidence/operations/rotation-itn-matrix.cjs/json/log.
- Temporarycompare-rotation-history.cjs reuses existingparsePayFastHistoryCsv.
  It is read-only handover tooling,not a new Admin or automatedpaymentworkflow.
  Exactsavedcomponentmatches flagged forfreshlive/providerreview;ambiguous/missing/
  inconsistentallocation rejected,reversalsreviewed,duplicateevidence de-duped,
  conflictingprovideridentity flagged,processedreceiptsnotaddedagain. Unmatched
  doesNOTmeanfailed/cancelled/unpaid. Nineisolatedcasespass;fix caught by first
  conflicting-reference test retained. No actualproviderexportwasavailable/run.
  Future command:node local-evidence/operations/compare-rotation-history.cjs
  <protected-snapshot.json> <authenticated-PayFast-export.csv>. Outputprivate0600;
  never blindlyapplyit or extrapolatebanksettlement.
- Existing serverconfirmation calls validationendpoint without MerchantKey or
  passphrase arguments;addinganotherlocalsignaturematch alone cannot guarantee
  providerVALID afterrotation. All merchant/source/amount/server checks muststay.
  No global two-key acceptance,oldkeyoutbound use orarbitrarycallbackreplay added.

### Specific Unresolved Integrity And Recovery Gap

- Old-signedafternewdeployment(ornew-signedbeforeupdateddeployment) callback
  currently gets durableREJECTED/HTTP200 and cannot be assumed retried.
  recordItnReceipt stores rawbodyHASH plus selected evidence,not completeordered
  signatureparameters;the original signedrequest cannot be reconstructed from
  that receipt alone for independent old/new verification. Recording a rejection
  is not automatic fulfilment/recovery.
- ExistingPOST /api/admin/payfast-reconciliation imports authoritativeCSV and
  flagsreviewactions;it does NOT call reconcile_verified_payfast_payment_atomic,
  creditpaymentorcomplete ticket/lifecycle recovery. Search found only migration
  definitions for the service-only recoveryfunction,no applicableAdmin caller.
  Its database/hash/index existence is not end-to-end postrotationrecovery proof.
- A secure evidence/quarantine/comparison contingency has been prepared/tested,
  but a fully verifiedold/newacceptance-and-recovery path is NOT established.
  Validpaidbookings can remainuncredited/unticketed afteralternate-signature200,
  pending manualauthoritative reconciliation/operationalreview. Treat this as
  a real blocker rather than asserting a15-minute recovery guarantee.
- ThereforeNOmaintenanceactivation,NOmonitorarming,NOactivationemail,NOcredential
  rotation. Owner explicitly requested genuine blockers before proceeding.
  Do not askforunavailablepre-rotationdashboardaccess;resolve/test the scoped
  transition/recoverygap before declaring safe. Freshbackup/fontrelease verified
  above remain intact. Noadditionalappchanges/deployment for this assessment.

## 21 December 2026 - Font-Only Release And Conditional Rotation Preparation

STATUS: FONT RELEASE AND FRESH BACKUP VERIFIED; PAYMENT READINESS NOT ESTABLISHED

### Final Verification And Safe Hold

- Production release de8186608b9d5a61dc97cc70bd82f21444f90865 completed
  20:35:16UTC21December. READY dpl_G4XGLETH59RzhrZ1gXx7Hz7QXRwX matches
  live /admin and /book(200)at20:36:02UTC. Maintenance status200 with approved
  copy,OFF,enquiryfalse. Privatecountdown-production-verification.json.
- FreshProduction backup SUCCESS:existingworkflow run50830654003 attempt2,
  job157091471853,20:30:48->20:33:33UTC(22:33:33SASTcompletion).
  Dumpkey production/2026/12/21/zingara-production-2026-12-21T20-31-01Z.dump;
  manifest sameprefix/namewith.manifest.json;size179,930,906bytes.
  SHA256 e6daa0b7f9f777c7a778af1c8c86a4952687ff1cf0a4b4586f8261e60c653e49.
  Existingread-onlydump,pg_restore--list,manifest/R2size/metadata,full dump and
  manifestdownload/SHA256comparisons all passed. Exactjoblogs inspected forsafe
  metadata only,no dumpcontents/secrets printed. Workflow matchescurrent source,
  SHA2560b9c102a398de23a90676b87dafccd3f0ea3c2cfd23a8c7d60c3129994016ce5.
  Privatefresh-backup-verification.json,originalbackups/retentionunchanged.
  Verification link:https://github.com/kaden-damon/zingara-booking-platform/actions/runs/50830654003/attempts/2
- Read-only20:36:06UTC config:revision3,staff/publicOFF,activationnull,enquiryfalse.
  No new configuration/migration/financialbookingwrites in this phase.
- Currentprovidertransactionexport/signing/session-validity/recovery confirmation
  unavailable. Local82processedITNs/0pendingreceivedreceipts do NOT reconcile
  provider-side sessions or unreceivedcallbacks. Preparation incomplete:NO-GO.
  No monitor armed,no modesactivated,no activationemail,no credentialaction.
  Kaden must NOT generate credentials yet. Next owner action:provide authoritative
  export and providerdelayed-ITNanswer;recheck all readiness/backupfreshness before
  existing60secondmonitor,then notify/pause only after verifiedsafeactivation.
- Existingforward-recovery/changeoverprocedure retained. Target10-15minutes
  begins only after evidence clears beforehand;do not put platform into maintenance
  while waiting forprovider. No uninformed timeout/drain assumption introduced.
- Finalrecords committed locally only per README to avoid another documentation-
  only deployment. Isolatedworktrees/services/data untouched.

- Latest owner instruction permits existing60secondquiet monitor/maintenance only
  after preparation and payment risk clearance. Do not arm based solely on quiet
  or absent callbacks. Credentials are still owner-only;pause after safe verified
  activation. Conditional notification:kaden@kaden.co.za,subjectexactly
  Zingara — Maintenance Mode Activated,actualactivationtime/SAST,paymentreadiness
  and whether safe to generate credentials. No notice unless activation verified.
- Source reused:MaintenanceCountdown plus its existing Admin call. Only digit
  font switches to staff14px/public16px,weight500,goldunchanged. Other layout/
  copy/timer/requests/control logic unchanged. Permanent typography assertions
  added to existing maintenance test. Actual local component computed styles
  prove both sizes/weight/colour;privatecountdown-preview.log/PNGs.
-146financial/maintenance/countdown checks pass,build mandatory125pass,unchanged
  budgetsraw1,310,457/1,320,000;gzip319,618/320,000;largest167,420/170,000.
  Scopedlintpasses;no unrelated fullAdmin baseline lint refactor/suppression.
- Explicit fresh Production backup through existing workflow,not a new pipeline:
  rerun50830654003 attempt2/job157091471853,started20:30:48UTC. Sourceworkflow
  still990adccc but dump reads currentProduction including current migration
  ledger;workflowfile identical oncurrentmain. No app deployment for backup.
  Successful dump/list/manifest/R2download size+SHA256 now verified above.
- Current20:31:17UTC read-onlyevidence:1activepaymentwindow,25activelinks,
  2029outstandingbookings,26positivependingpreparations24h,0pendingreceivedITNs,
  82processedreceiptsin24h,0providerreconciliationimports;both modesOFF/revision3.
  All retained positivependingwithoutproviderID:124attempts/69activeoutstanding
  bookings,302/186nowpaidbookings(oldpreparations),1474/1446inactivebookings
  (provideroutcomeunknown). No charge/failure/settlement inferred from these rows.
- Available downloaded CSV filenames end23November;not current transaction
  evidence. Primary mailbox searchesPayFastpassphrase/ITN since16December yielded
  no matchingprovideranswer. Requested currentexport and delayed-ITN signing/
  retry/recovery confirmation fromKaden without requesting credentials.
- Official provider articles rechecked:
  https://support.payfast.help/portal/en/kb/articles/what-causes-the-itn-security-check-errors-20-9-2022
  https://support.payfast.help/portal/en/kb/articles/why-am-i-not-receiving-the-itn-callback-20-9-2022
  https://support.payfast.help/portal/en/kb/articles/how-do-i-enable-a-passphrase-on-my-payfast-account-20-9-2022
  They require matchingsecuritychecks/accessibility,but do not establish which
  passphrase signs delayed/pre-existing sessions after immediate invalidation.
  No securitycheck bypass,old-keyfallback,newcryptographic scheme orcallbackreplay.
- Safe recovery remains existing durable receipt before validation,retain rejected
  receipt/audit,resolve using authoritativePayFasttransactionevidence and existing
  duplicate-protected reconciliation. Invalidsignature currently200/rejected:
  cannot assume provider retries. Unknownsigning is a NO-GO until cleared.
- Preparation sequence targets10-15minutes only after providerreconciliation and
  verifiedbackup are completed beforehand. Deploy font-only verifiedsource first;
  recheck readiness;armexistingmonitor;verifybothON/paymentstart503/ITNroute
  untouched;notifyowner;pauseforownersecretgeneration/secureexistingenvironment
  entry;deploysameverifiedsourcewithnewbindings;verify/reconcile;explicitlyreopen.
  Failure staysclosed only asnecessary for realchangeover;noactivation at all
  while readiness fails. Oldinvalidcredentials/deployment are not a rollback.
- This phase has no realpayment,email,financial,booking,seating,maintenance or
  credentialwrites;isolated environments untouched. Release/backup evidence
  appended on completion;monitor remainsUNARMED at this checkpoint.

## 21 December 2026 - Maintenance Page Refinements After e7ea98e3

STATUS: PRODUCTION RELEASE VERIFIED; MAINTENANCE OFF

### Completed Release And Live Readback

- Application a4eed07f93dceb52705d2b47e21e75539f893929 pushed to main,
  Vercel completed21December20:18:36UTC. READYdeployment
  dpl_32Qni15aaam2u4RUjLUAdRiyyBZg matches live /admin,/book,/find-booking,
  /royal-decrees. All return200 on20:19:07UTC check; public API200 contains exact
  approvedcopy,maintenancefalse,enquiryfalse. Operations401 withoutcredentials;
  ITNGET405,not a maintenance interception. No callback or payment submitted.
- Both retained links lead to actual livepages200 and remain outside the booking
  maintenance boundary; enquiry/ticket privacy/payment safeguards remain as tested.
  ON-state restoration and blocked payment attempts verified in isolatedfixtures,
  not by activating Production or logging in as realstaff/customer.
- Read-only Production config20:19:21UTC:revision3,both maintenance modesfalse,
  activationnull,enquiryfalse. No migration. Single HTTP timings/private JSON
  retained in refinements-production-verification.json;not P95measurements.
- No monitor armed,maintenance activation,credentialchange,email,financial,
  booking orisolatedenvironment action. New previews supplied for ownerapproval.
  Finaldocumentation kept in local-only commit per README;no redundant redeploy.

- This supersedes earlier preview styling/staff copy/expiry text only. Public
  approved wording, activation-based30minute estimate, safe status handling,
  permissions, payment guards, genuine ITN processing and rotation holds remain.
- Reused existing components and polling, no new infrastructure/migration. Staff
  existing branch now compact/centred, Scheduled Maintenance heading and exact
  approved message. Check Again removed. Shared countdown contains no customer
  wording and both pages expire to exactly: Maintenance is still in progress.
  Please check back shortly. No timer path disables maintenance.
- Public panel centred, reduced heading/padding, logo96->128px, countdown enlarged.
  Existing email and both links retained, enquiry conditional/control/API intact.
  Only exact legacy staff default normalizes to approved message; custom messages
  still retained. Configurable enquiry default remains unchanged for future use.
- Owner explicitly authorised upcoming-window enquiry OFF and approved staff
  message. Existing save_system_maintenance_atomic invoked by privileged support
  transaction with revision/row-lock checks and both modesOFF assertions. This
  was an owner-authorised configuration write, not an authenticated staff API test.
  No staff identity impersonated:actual actorCodex(owner-authorised support),
  roleSystem,nullstaff/auth IDs,requestmaintenance-refinements-20261221.
  Append-only audit5191c2be-1585-421f-bada-0298348c7385 records before/after.
  Revision2->3 at20:15:30.529796UTC,both enabledfalse/activationnull. No financial,
  booking,seating,ticket orcredential changes. No migration or permanent automation.
-170combinedfinancial/capacity/maintenance/countdown tests pass. Isolated actual
  staff/payment handlers retain12+12guard cases,0downstream/provider calls; actual
  enquiryPOST409 with disabled flag before anywrite. Existing ticket/find-booking
  routes retain normal privacy/verification, outside public booking boundary.
- Browser actual PublicMaintenanceBoundary and exact extracted Admin branch plus
  actual refresh effect:reload preservesactivation,countdownexpiry staysclosed
  onboth,30/60second timedpolling restores normal views,503never falselyopens,
  enquiryhidden andcanbeenabledforfutureuse,link targets retained. Fixtures only,
  no Productionactivation/customerverification/payment/callback sent.
  Corrected harness clock installation order(beforemount) after initial virtual
  polling timeout; no unrelated application polling change or test suppression.
- Typecheck/changedmoduleslintpass. FullAdmin baseline lint issue remains as
  documented earlier,not changed/suppressed. Build passesfinancial125 and unchanged
  raw1,310,403/1,320,000;gzip319,580/320,000;largest167,413/170,000.
  All three metrics slightly belowe7ea98e3; no claim of a runtimeP95 benchmark.
- Private updated previews/fixture/logs remain local-evidence/operations:
  public-maintenance-refined.png,staff-maintenance-refined.png,
  public-maintenance-expired.png,refinements-preview.cjs/log,
  refinements-regressions.log,refinements-guards.log,window-configuration.json.
- Maintenance staysOFF,60secondmonitorUNARMED,PayFastcredentialsunchanged.
  Deployment/live link verification appears above. Rotation NOT READY
  pending existing provider/reconciliation/backup evidence and separate approval.

## 21 December 2026 - Authorised Operations Continuation From f115c31

STATUS: PRODUCTION RELEASE VERIFIED; MAINTENANCE OFF; ROTATION NOT READY

### Final Release Evidence

- Release e7ea98e3d4953cddb5b915c2654f3f9559e6ac17 includes localf115c31,
  pushed through existingmain/Vercel workflow. Vercel completed19:56:04UTC,
  21December2026. READY dpl_79x1QdXFwe76b7DcPFPsjdqiUARq matches live
  https://book.zingara.co.za/admin and /book data-dpl-id.
- Read-only live checks19:56:39UTC:Admin200(471ms),Booking200(258ms),
  public maintenance status200(366ms) with exact approved copy,OFF,null enabledAt;
  protected Operations401(257ms) unauthenticated;ITNGET405(402ms),not a maintenance
  response. No ITNPOST or realpayment test performed. Single whole-response
  timings are not P95/server latency or proof of broad performance regression.
  Cloud completed the same build/financial/performance-budget gate; exact measured
  byte totals above are local. No limits raised.
- Installed only migration20261221220000 at19:54:18UTC. Function hash
  829a13187d602c6659b0d62aea588d71;anon/authenticated EXECUTEfalse,service_role true.
  Revision2/maintenance configuration hash unchanged before/after,staff/publicOFF.
  Readback0activewindows,25links,2023outstandingbookings,1445expiredholds,
  24positivependingpreparations24h,0receivedITNspending. Provider progress and
  confirmation remain null/unknown;these dated counts are not rotation clearance.
- Private migration-verification.json and production-verification.json retain
  installation/live evidence. Actual authenticated Production Operations UI
  session was unavailable; original handlers/guards were exercised with isolated
  staff-equivalent transports and actual summary SQL installed/read back. Do not
  misstate this as a genuine staff login or live maintenance activation.
- Temporary monitor seven deterministic local simulations pass:60second trigger,
  reset on activity,missingauthorisation,boundeddata,multipleowner sessions,
  finalactivity and uncertainPUT without retry. Zero network calls;not armed.
  local-evidence/operations/monitor-check.cjs/log. Owner must approve previews and
  activation separately. No realpayment,email,financial,seat orcredential changes.
- Final documentation closeout is retained as a local-only scoped commit per
  README;do not push a redundant documentation-only Production deployment.

This section supersedes the earlier deployment hold and ten-minute quiet-window
proposal below. The latest owner instruction authorises this Operations release.
Maintenance activation and all credential actions still require separate approval.
All earlier counter/history findings and financial/isolation safeguards remain.

### Maintenance Verification And Previews

- Existing paths reused: SystemMaintenancePanel, PublicMaintenanceBoundary,
  platformMaintenance, serverAdmin requireActiveStaff and three checkout routes.
  No duplicate control, preview bypass route, permanent automation or new polling.
- Original approved customer text is stored in shared defaults verbatim. Only
  exact former default heading/message normalize to the approved replacement;
  custom messages/settings remain unchanged. Original landing logo retained.
- MaintenanceCountdown uses saved enabledAt plus30minutes, never local page-open
  time. SQL save_system_maintenance_atomic preserves enabledAt while still on,
  including text edits, and stamps actual server activation on OFF-to-ON.
  No preference/migration change needed for the timer. Unknown activation gets
  no invented deadline; expiry displays delay text and never opens booking.
- Confirmed display defect: a503status response included default OFF config.
  Public component previously accepted it and could show children incorrectly.
  It now ignores failed responses; server guards were always authoritative.
  Permanent response-order/wording/timestamp/ITN tests added.
- Real component headless local fixture: existing public interface displays
  approved copy/logo; reload retains25-minute remaining estimate from actual
  fixture activation; time advance past30minutes leaves booking closed; existing
  focus-triggered visible refresh detects maintenance disabled and restores
  children. One enquiry submitted to local-only fixture, no real email/data.
  This does not claim Production maintenance was activated or timed poll observed.
- Staff screenshot extracts actual existing non-Super-Admin maintenance branch,
  using same branding/timer. Staff preview shows expired-estimate state; public
  preview shows running timer. Sources/PNGs/private logs:
  local-evidence/operations/{preview.cjs,preview.log,public-maintenance.png,staff-maintenance.png}.
- Isolated actual serverAdmin guard12 cases: both venues, Box Office/Super Admin,
  OFF/ON/OFF; staff mutation blocked only while ON, recovery exemption retained.
  Actual three checkout POST handlers12 cases: both venues/roles,503 before any
  downstream/provider/cleanup call. No active-link lookup/payment start executed.
  local-evidence/operations/guard-check.cjs/log; auth/SQL transports simulated.
  No claim of genuine live callback testing or live staff login.
- ITN handler has no public/staff maintenance guard; durable receipt and existing
  signature/source/merchant/amount/server validations remain. No weakening or
  replay. Existing fixture/source tests retained; delayed credential-signing
  semantics still require provider evidence, not a simulated assertion.

### Failed Admin Label Regression

- Previous failure retained in local-evidence/operations/affected.log and earlier
  record below. The test required the former zone-wide capacity editor strings.
  Approved29e9114a removed that editor on24November; current floorPresentation
  labels and bindings are the approved display contract, not a capacity bypass.
- Updated only obsolete wording assertions to Public seats/Total approved
  seating, staff-only extra-capacity explanation and actual base/effective
  capacity bindings. getOperationalZoneCapacity assertion and all financial,
  permission/SQL/capacity regression cases remain. No UI control restored/hidden.
- Combined mandatory financial/capacity/maintenance/Operations/countdown169/169.
  Typecheck passes; exact-source build passes mandatory financial125 and unchanged
  budgets: raw1,310,573/1,320,000;gzip319,623/320,000;
  largest167,462/170,000. Gzip headroom377bytes; cloud gate still mandatory.
  Changed modules lint passes. Full-file Admin lint has two pre-existing
  react-hooks/set-state-in-effect errors in calendar effects: baseline990adccc
  lines2912/2925, current2922/2935, identical rules/code. Baseline JSON/private
  lint logs retained; no lint rule disabled or unrelated effect refactored.
  No additional multi-device visual programme requested or claimed.

### Pending Transaction Reconciliation - Read-Only Evidence

Snapshot21December19:45:31UTC /21:45:31SAST, retained positive pending attempts
without provider transaction ID, grouped against current booking state:

| Cohort | Cape Town attempts / bookings | Johannesburg attempts / bookings |
| --- | --- | --- |
| Active outstanding booking |67 /38|56 /30|
| Booking now paid, old preparation retained |174 /112|128 /74|
| Inactive booking, provider outcome unresolved |810 /787|663 /658|

These are attempts, not confirmed charges or payment failures. Totals1,898
attempts across the shown cohorts; do not add per-cohort booking counts as unique
provider sessions.79durable ITN receipts in preceding24hours all processed.
No provider reconciliation imports available. Nothing deleted, expired, marked
paid or replayed. Paid booking plus old preparation does not establish whether
that specific provider session could still complete.

Required evidence: PayFast transaction-history export covering outstanding/
retained preparations, status/session validity for unresolved attempts, provider
transaction IDs/gross amounts/status/timestamps and ITN retry records. Use existing
protected reconciliation workflow for evidence-backed reconciliation; POST import
writes audit/provider records, so no import was performed in this read-only review.
Missing exports cannot be replaced by zero observed users or zero pending ITNs.

### Temporary60-Second Monitor - Prepared, NOT ARMED

- Local-only local-evidence/operations/arm-maintenance-once.mjs, not deployed or
  a permanent automation feature. Requires --authorised-by-kaden and existing
  secure authenticated Super Admin bearer session via environment, never command
  argument/document/log. Never print the token. Run only after explicit approval.
- Poll existing Operations/status endpoints every30seconds. Three successful
  observations spanning at least60monotonic seconds must show no detected public
  or other staff, at most Kaden's single session bound to verified profile ID
  e8598359-54a0-4e1f-a635-1ec8ae02cb78, zero active payment windows/checkout
  sessions/booking locks. Telemetry's existing3-minute recency is conservative.
  New staffProfileId field uses already-selected data; no extra SQL.
- Reset elapsed observation on activity. Incomplete/bounded-full/error responses
  stop fail closed. Recheck counts/locks immediately, read current maintenance
  revision and PUT existing confirmed audited endpoint once with both modes ON,
  public scope FULL. Verify saved state/timestamp, then exit. Uncertain response
  stops: inspect state, never blind retry. No automatic reopening/credential action.
- This monitors DETECTED activity only; it cannot certify absent provider sessions.
  Maintenance may be activated at the first qualifying opportunity once authorised;
  credential rotation remains separately blocked until provider reconciliation,
  zero locks/windows and all other evidence are freshly rechecked.

### Changeover Plan And Downtime Target

1. Before any maintenance window, obtain PayFast's written delayed-ITN signing/
   retry/session-validity answer and authoritative transaction reconciliation.
   Immediate credential invalidation/no grace is the owner's provider evidence.
   Existing invalid signatures receive200/rejected; do not assume automatic retry.
   Do not add old-key fallback, bypass validation or rotate while this is unknown.
2. Obtain approval of both attached local previews, then explicit authority to arm
   the one-shot monitor. Monitor can enable both existing modes only after60seconds
   of detected quiet. Recheck all readiness immediately before rotation.
3. Prepare the fresh backup using existing Production database backup workflow
   .github/workflows/production-backup.yml, manual dispatch on approved main.
   It already uses pinned ECR PostgreSQL17, read-only dump, R2 upload/download,
   size/manifest/SHA256 verification. Record successful run/time/object/checksum.
   Run before activation where feasible and confirm freshness immediately before
   rotation; never restore over Production or treat an unverified run as backup.
4. With modes ON, verify blocked new starts/old links/Super Admin payment routes
   without real payments; genuine incoming ITNs remain reachable. Reconcile/drain
   provider sessions and delayed receipts. Public enquiry/FindMyBooking remain.
5. With separate explicit rotation approval and secure PayFast/OTP access, Kaden
   changes Merchant Key/Passphrase and enters values directly into existing
   Production secret controls. No credentials in chat/CLI/logs/files. Preserve
   MerchantID/URLs and prepare the already-verified source deployment beforehand.
6. Deploy current approved source with new secret bindings, verify READY/live
   alias and nonlive payment/regression fixtures. Real payment verification needs
   explicit transaction approval; no such transaction is authorised here.
7. Reconcile callbacks/provider evidence and tickets. Recovery stays closed and
   corrects forward with current valid credentials; old-secret deployment rollback
   is not valid after immediate invalidation. No callback replay, invented receipts
   or Production database restore. Escalate to PayFast if delayed signing prevents
   validation; use existing evidence-backed reconciliation with applicable authority.
8. Kaden approves reopening; disable both modes explicitly through existing audited
   controls. Verify normal public/Admin/payment-link recovery, monitor real ITNs.
   Countdown expiry never performs this step.

Target10-15minutes only for secret entry/deployment/post-check/reopening, after
backup and provider work is complete beforehand. It is not a deadline to override
unresolved exposure. Rotation NOT READY/NOT COMPLETE; no maintenance/credentials
were changed in this continuation. Release/live evidence appended after deployment.

## 21 December 2026 - Operations Audit And Rotation Readiness

STATUS: NOT READY FOR ROTATION; LOCAL CORRECTIONS PREPARED; RELEASE NOT AUTHORISED

### Boundary And Recovered History

- Separate worktree production-platform-operations,branchcodex/production-platform-operations,
  parent990adccc. Read AGENTS/README/CURRENT_TASK,existing capacity/financial and
  issue closure records,maintenance tests/migration20260901170000,Phase23telemetry,
  Phase65 payment reconciliation/holds,ITN reliability,17December deposit/backup
  fixes. Relevant Next route-handler guide read before edits. No interrupted work
  for this task existed. Unrelated dirty work and isolated environments untouched.
- No Production maintenance activation,deployment,migration installation,
  credential generation/change/invalidation,real payment/refund,email or financial
  amendment authorised or performed. User requires another approval for each
  consequential changeover stage. No secret values belong in this record.

### Counter Definitions And Confirmed Defects

- Old76AwaitingPayment = count payment_status pending_payment in an unordered
  limit500booking query,including cancelled/archived/historical rows;not filtered
  to selected period,not an active payment window or a PayFast session. Present
  first500SQLsample has500pending rows; different unordered sample/time means
  historical76cannot be independently reconstructed. This is a confirmed counter
  definition/query defect,not76proven failed or outstanding provider payments.
- ActiveNow=platform_sessions last_seen within3minutes,bounded75(default)/100max.
  PublicGuests=public session rows,not independently verified people;StaffOnline
  deduplicates staff IDs. AtCheckout=observed browser stages,not provider status.
  BookingJourneys=bounded derived journeys,not totalbookings. RecentErrors=bounded
  warning/error events in period. PlatformStatus=sampled telemetry/incidents,
  not an independent full health or credential readiness assessment.
- Funnel distinct IDs deduplicate repeated event types; historical server/browser
  records can coexist legitimately. Previously unrelated numerators/denominators
  produced rates>100%;localfix intersects observed cohorts. Even corrected rates
  are bounded telemetry,not a season-wide financial conversion report.
- Confirmed staff-anonymous placeholders arose because every staff presence row
  with journey_id was injected into customer journey summaries. Current database
  has132staffsessionrows with journey IDs(all retained history,not132online).
  Localfix only injects public presence and excludes Admin-route events. It does
  not rewrite/delete historical telemetry or assert every unknown identity known.
- Same ITN request emits confirm_payfast_itn and complete_booking_from_itn with
  the same duration;local performance summary now counts only confirmation once.
- Old milestones wrongly inferred provider redirect from server preparation,
  TicketsReady from bookingconfirmed and ConfirmationSent from booking_completed.
  Localfix requires browser redirect stage and marks absent ticket/email evidence
  Notverified,never asserts nonexistent delivery. Received/validated receipt flags
  still reflect recordedconfirmation events,not a complete receipt-ledger audit.
- Today boundary corrected to Africa/Johannesburg instead of server-local midnight.

### New Local Payment Evidence Contract

Prepared read-only service-only RPC platform_operations_payment_evidence, migration
20261221220000,not installed. It replaces the arbitrary500booking query; ordinary
Operations retains six actual SQL calls per refresh. No background job/new polling.
Scalar counts are database-wide/current,not affected by telemetry display filters:

| Counter | Meaning / Limits |
| --- | --- |
| Active payment windows | Nonarchived new/pending bookings,unexpired saved public hold,positive amount still due. Other staff/historical arrangements may have no public hold. |
| At PayFast | Unknown: preparation/redirect is not authoritative live provider activity. |
| Awaiting provider confirmation | Unknown: browser return/pending local row alone does not prove a successful provider transaction awaiting ITN. |
| Received ITNs pending | Durable receipt status other than processed/rejected. Zero does not prove no future callback. |
| Expired holds | All-time count with saved public_checkout_expired_at. Not every abandoned browser visit. |
| Pending preparations24h | Positive pending payment rows created in24hours. Multiple attempts can belong to one booking;not charges or provider sessions. |
| Outstanding bookings | Active new/confirmed/pending/checked_in,unarchived,total>recordedpaid. All channels/payment agreements;not just PayFast. |
| Active links | Active/unexpired links on active outstanding bookings. Multiple links possible;per-link snapshot validation remains required at checkout. |

Snapshot21December21:22:40SAST:1activewindow,2022outstandingbookings,25activelinks,
1444expiredholds,25pendingpreparations24h,1664allpendingpaymentbookings,5public
sessions,0unprocessedITNs,0providerreconciliationimports. Counts are dated;never
reuse as readiness clearance.21:27:29SAST has0livebookinglocks,135nonAdmintelemetry
events in last10minutes. Rawevents mayduplicate;this does not demonstrate quiet.
Only snapshots collected,no10-minute continuously observed zero-user certificate.

### Maintenance And Delayed Payments

- Existing staff maintenance checks each non-GET/HEAD/OPTIONS authenticated
  mutation;SuperAdmin exemption preserves recovery access. This is NOT a global
  payment-stop switch. Public full/payments scope separately gates new starts.
- Existing POST /api/payfast/checkout,payment-links/[token]/checkout and
  corporate-payment/checkout all gate public payment maintenance before attempt
  preparation. No separate Admin-only PayFast initiation route found. Manual
  payment-link creation may still produce a link;its checkout remains blocked.
- Full scope gates protected public booking/payment actions,not every GET or
  customer record lookup. FindMyBooking/tickets remain readable. Maintenance
  enquiries use existing separate ledger/rate limits,no bookings/payments/tickets.
  Preserve explanatory copy and approved deposit/NYE/grandfathering rules.
- Existing public reservation window30minutes;expiry is workflow/cleanup driven,
  not a guaranteed exactly-on-the-second timer. Staff/historical bookings without
  that hold are not automatically abandoned. Browsercancel alone is not verified
  failure. Verified failed/cancelled ITNs and late paid-capacity recovery keep
  their established evidence/capacity/ticket/duplicate rules.
- Genuine ITN POST is outside maintenance. Existing route durably records receipt
  before signature/source/merchant/amount/server checks. Invalid signature remains
  rejected,HTTP200,not automatically a future valid callback;changing passphrase
  can therefore require independently verified reconciliation of delayed receipts.
  Do not disable validation,accept arbitrary old signatures or replay callbacks.
- Official references consulted21December:
  https://developers.payfast.co.za/docs/itn-instant-transaction-notification/
  and https://support.payfast.help/portal/en/kb/articles/what-causes-the-itn-security-check-errors-20-9-2022
  require signature/data/source validation;they do NOT establish which passphrase
  signs a callback for a checkout started before credential replacement.
  Kaden reports immediate invalidation/no24hgrace and confirmedOTP/accountaccess.
  Delayed-signing semantics remain UNCONFIRMED;do not infer grace from documentation.

### Local UI And Health Changes

- Existing interface regrouped,not rebuilt:PlatformOverview,MaintenanceControls,
  LiveActivity,Bookings&Payments,SystemHealth&Performance,AdvancedTools.
  Disclosures reduce scrolling;live/payment controls and original filters,
  templates,drilldowns,refresh,retention and fixedQA controls retained.
  No QA/refund/cleanup operation executed;existing controls/permissions untouched.
- Health jump opens its disclosure. No new polling:visibleOperations30s,
  visibleHealth60s remain independent payloads. Their cadence is not continuous
  readiness evidence. Counts/RPC replace one existing query,not add polling load.
- SMTP,push andPayFastconfiguration presence no longer displayed as measured
  healthy provider service. They explicitly show configuration-only/unverified
  and warning rather than a false overallgreen. No real SMTP/push/payment probe.
- UI live responsive/authenticated fixture acceptance remains OUTSTANDING. Browser
  control tooling unavailable in this resumed environment;browser skill path also
  unavailable. No desktop/tablet/mobile or physical-device claim is made frombuild.

### Verification, Gates And Remaining Work

-125mandatoryfinancial regressions pass.6newpermanentOperations regressions pass;
  existingmaintenance/presence tests cover public scopes,staffexemption,enquiries,
  guard ordering,ITN accessibility and safe failure. New both-venue simulated
  activation/deactivation calls actual publicguard,never a live preference write.
- Typecheck and scoped ESLint pass. Build enforces existing unchanged budgets.
  Initialcompiledlocal:raw1308880/1320000,gzip318936/320000,
  largest167379/170000;finalbuild evidence appended at closeout below.
- Candidate summary SQL executed only in pg_temp under rollback,reading actual
  records:EXPLAIN ANALYZE32.62ms,9804sharedhits,zero dirty/writeblocks. This is
  one warm read,not a representative concurrency/P95 or installedserviceACL test.
  Migrationgrants are service-only;actualinstalled grants await approved release.
- Existing operationalZoneCapacity.test.ts Adminlabel assertion still FAILS.
  It requires seven snippets belonging to the removed zone-wide editor. Approved
 29e9114a(24November)removed that control;this is a test/approvedUIcontract mismatch,
  not authority to restore an editor or replace assertions just to obtain green.
  Test unchanged and failure retained for regression audit. No release is permitted
  with this required gate unresolved. No financial/capacity safeguards weakened.
- Full authenticated API/SQL integration fixtures,all responsive views,delayed-ITN
  recovery exercise,cloudbuild/livepostdeploy,broadercounterclassification fixtures
  remain unverified. Localfixture helper tests do not establish all these outcomes.
- Latestbackupverification not established for this changeover. Existing verified
 17December recovery/fix preserved. GitHubconnector refused workflow-runs request
  (INVALID_ARGUMENT);no freshness claimed from oldevidence. Need freshworkflow
  successfuldump/R2size+manifest/readbackSHA256 immediatelybefore eventualrotation.

### Exact Controlled Changeover Procedure (Not Executed)

1. Obtain PayFast written answer for immediate key/passphrase invalidation and
   delayedITNs:signingkey selection,queuednotification retries,session lifetime,
   authoritative pertransaction query/export and recovery after oldsignature
   rejection. Securely validate in supported nonlivefixtures;do not infer from
   unrelated gateway/encryption-key notices. This is a hard NO-GO until resolved.
2. Finish outstanding acceptance/gates,including Adminlabelcontract decision,
   actualresponsive/authenticatedmaintenance-on/off fixtures,bothvenues,allthree
   checkoutPOSTroutes,SuperAdminpaymentstarts,zero/NYE/grandfatheredpayments,
   delayed/duplicateITNs and recovery. Retain original invoice/receipt hold.
3. Kaden reviews source/migration/tests/runbook and approves deployment explicitly.
   Release only scopedfiles,apply requiredread-onlyRPCmigration with grants,
   verify exactREADYcommit+livealias and all postdeploychecks. This approval is
   separate from permission to activate maintenance or rotate secrets.
4. At approvedchangeover,record UTC/SAST time and owner;enable existing Staff
   Maintenance and Public Maintenance FULL using audited revision-guardedAdmin.
   SuperAdmin recovery remains available;do notputtheITN behind an edge/sitewide
   password,networkblock or maintenance response. Confirm all newpaymentstarts
   blocked including oldlinks,corporate andSuperAdminrequests. Do not submit real
   checkouts as a probe;use an approvedsafeinvalidfixture/no-provider path.
5. Drain oldprovider sessions and reconcile ALL potentiallyinflight attempts,
   including olderpendingrows withoutfreshbrowserpresence,using PayFastexport/
   transactionstatus/ITNledger. Pendingrows and absentITNs alone are not clearance.
   Resolve recordedpaid-but-unfulfilled/capacity exceptions separately;nofakepaid
   values,automatic refunds or destructive cleanup. Abort if unresolved exposure.
6. Observezero detectedpublicusers andotherstaff(excludeonlyKaden'sverifiedID)
   continuously for10minutes;zeroactivewindows,checkoutlocks andbookinglocks.
   Resettheclock on anyactivity/data-gap. Recheck servercounts andPayFast evidence
   immediatelybeforechange,notjusttelemetry;absenceoftelemetrycannotproveabsence.
7. Run the existing approvedProductionbackupworkflow and verify freshsuccessful
   dump/R2objectsize/manifest/readbackSHA256. Recordtimestamp/run/object/checksum,
   neversecret/dumpcontents. Preserveallretention/backups;neverrestoreoverProduction.
8. WithfreshKadenapproval andsecureaccount/OTPaccess,Kaden performs credential
   generation/replacement inPayFast. PutnewMerchantKey/Passphrase intoexisting
   Productionsecretsettings through secureentry only;neverchat,clipboardexport,
   committed.env,CLIarguments orlogs. KeepMerchantID/URLs/environmentunchanged.
   Immediateinvalidationmeansstaleapplicationsessionsmayfail;maintenance stayson.
9. Deploy approvedknown-goodapplication withnewenvironmentbindings. Do notpromote
   anoldVerceldeployment carryinginvalidoldsecrets. Verify readiness/configpresence
   withoutloggingvalues,then exerciseapprovednonliveintegrationfixtures. Any live
   financial verification needs separateexplicittransactionauthority;not granted here.
10. KeepincomingITNaccessible. Retainoldreceipt/auditevidence;reconcileanyrejection
    using authenticatedPayFasttransactionevidence through existing protected
    /api/admin/payfast-reconciliation workflow. Do not turninvalidcallback intoa
    payment orblindlyresend/replay/duplicate a provider transaction. If provider
    needsa dual-signing transition,design/authorise/test that separately first.
11. Failure recovery:keepbothmaintenancecontrolsON;stopnewstarts;retainrecords;
    correctforward withcurrentvalidcredentials andapprovedknown-goodsource.
    Oldkeyrollbackisnotassumedpossible. Providerassistance/newrotationrequires
    Kadenapproval. A database restore is NOT a credential-rotation rollback.
12. Reconcileprovider/localpayments/receipts/tickets andexceptions;confirmexactlive
    release/permissions/capacity/financialrules;Kadenapproves reopening. Disable
    Public/Staffmaintenance explicitly through existing auditedcontrols,verify
    normalentry/recovery/links/bothvenues withoutrealpayments,then monitorerrors
    and genuinecallbacks. No financialbackfill,emailreplay orautounlocking.

Readiness is NOT satisfied and rotation is NOT complete. All consequential
actions remain on hold;local work is not a Production fix until verified/released.

### Local Checkpoint Verification

- Final exact-source npm run build passes,including125mandatoryfinancialchecks:
  raw1,308,880/1,320,000;gzip318,936/320,000;largest167,379/170,000bytes.
  No raisedlimits. Compared with990adccc,raw+1660,gzip+334,largest+334;
  remaininggzipheadroom1064bytes. Cloudoutput and runtimeP95notverified.
- Final combinedfinancial/maintenance/presence/newOperationscohort150/150pass.
  Separately executedretainedlabelcohort161/162pass;theknownonefailedassertion
  remains untouched. Do not combine repeatedfinancialruns intoinflatedtestcounts.
- Typecheck/scopedlint/diffcheckpass. SQLtemporaryreadbenchmark32.62ms. No
  productionRPCinstalled,providerrequests orrealfinancialwrites. Private generated
  test/build/query-planlogs remain untracked local-evidence/operations.
- Localcheckpoint only;no push,preview/Productiondeployment ormaintenancechange.
  Outstanding acceptance/provider/backup/quiet-window/labelgate owners remain
  explicit above;do not call this release-ready or credentialrotationcomplete.

DATE: 23 NOVEMBER 2026

STATUS: READ-ONLY PLATFORM AUDIT COMPLETE; PROVIDER TRACE AND OPERATIONAL FOLLOW-UP REQUIRED

## Scope And Safety

- Recovered AGENTS.md, CURRENT_TASK.md, README.md and the Phase 65,
  November public-payment-integrity and Microsoft 365 outage records.
- Existing branch/worktree and unrelated uncommitted work preserved.
- Production SQL was enclosed in `begin read only` / `rollback`; no checkout,
  payment, booking, message, ticket, invoice or data-changing RPC was invoked.
- Frontend 2.0 untouched. No code/configuration/migration changes, commit, push
  or deployment. No confirmed payment-processing defect justifies a release.
- Snapshot queries ran from approximately 10:43 SAST. Main 14-day aggregate window:
  9 November 10:48:13 through 23 November 10:48:13 SAST. Follow-up delivery
  queries used that start with the then-current ledger state.

## Theresa May

- One exact matching customer and one associated booking found: **ZNG-YW2USY**.
  Alternate names/contact identities cannot be excluded by this name match.
- Booking created 21 November 18:47:27.585 SAST, total **R7,700**, paid **R0**,
  outstanding **R7,700**. Currently cancelled/archived after automatic checkout
  expiry on 21 November 19:18:11.072 SAST. The balance is not a live payment
  instruction: an expired reservation is not automatically payable.
- PayFast checkout attempt **82255d28-9e92-4f33-aee6-15da2cd732c6** created
  21 November **18:47:28.722 SAST**: R7,700 booking allocation + R10 transaction
  fee = **R7,710 provider gross**. A separate zero-value reservation placeholder
  is not a second charge. Both local rows are pending, with no provider ID.
- Server checkout preparation returned 200 at 18:47:28.947; mobile browser
  recorded redirecting to PayFast at 18:47:29.660. No subsequent browser return
  event was recorded for this reference.
- **No ITN receipt of any status**, no imported provider event, no successful
  payment allocation, no ticket and no communication exists for this booking.
- This establishes the last platform-observed step, NOT the bank/provider's
  exact failure point. Banking-app approval is not settlement evidence.
- Integration: PayFast Aggregation hosted checkout. Shopper-selected payment
  instrument is not retained by these checkout/receipt records; `platform` /
  `payfast` identifies workflow/gateway, not card/EFT/CapitecPay/MobiCred.
- A bank hold, delayed callback, alternative merchant reference or capture
  cannot be excluded without PayFast/bank evidence. Do not promise no duplicate
  charge or attribute Theresa's attempt to MobiCred.

## Fourteen-Day Production Findings

- **986 distinct COMPLETE provider transactions / receipts across 971 bookings**, all `processed`,
  all linked to existing payments and bookings. No received rejected, failed,
  pending-processing or retryable-failure ITN in the aggregate window.
- Zero received-gross versus persisted-provider-gross mismatches in that cohort.
- Payment rows are `fully_paid` or `deposit_paid`; provider transaction unique
  index and pending-checkout-attempt index remain installed.
- **1,020** distinct references reached successful server checkout preparation;
  **193** have no processed COMPLETE receipt, including **188** unpaid archived
  reservations. These are incomplete checkout observations, NOT 193 proven
  banking failures or charged customers. Payment initiation telemetry commonly
  has both server and browser events; do not count both as separate attempts.
- Browser return telemetry: 79 cancelled events and 1,242 ordinary return events;
  events can repeat. Twelve checkout 429 events; no logged checkout/ITN HTTP
  5xx in the queried durable platform-event subset. This is not a complete CDN
  request-log claim. Ordinary returns are not proof of payment success.
- Daily confirmations continued throughout, including 57 references on
  17 November and 86 on 18 November. Calendar-day figures span different
  attempt cohorts and must not be used as conversion rates.

### Successful Payment Requiring Capacity Review

- **ZNG-X94SUT**, PayFast **341736879**: R6,170 gross / R6,160 applied;
  paid R6,160, outstanding R0, but booking remains cancelled with no ticket or
  communication. Successful callback first received **18 November 09:58:37.927
  SAST**, after hold expiry **17 November 07:50:40.857 SAST**.
- Existing audit `public_booking.late-payment-review-required` at 18 November
  09:58:39.194 SAST records `capacity_review`: four Golden Circle guests,
  only two seats available, deficit two, for the 2 December performance.
- Payment was preserved; automatic restoration/ticket issuance correctly did
  not bypass capacity. This is a confirmed paid-but-unfulfilled operational
  exception, not proof that payment allocation failed. Callback timing alone
  cannot establish when PayFast collected funds or why notification was late.
- Box Office must resolve capacity/booking eligibility or approved financial
  remediation separately. No restoration, seating change or refund performed.

### Separate Ticket-Validity Exception

Follow-up: the separately authorised 23 November recovery has now restored both
original ZNG-6MGLG2 tickets and released the stale snapshot correction. See
ZNG_6MGLG2_TICKET_RESTORATION_2026-11-23.md. The findings below describe the
pre-recovery audit state, not the booking's current ticket validity.

- A stricter valid-ticket check found **ZNG-6MGLG2**, confirmed / fully paid,
  R2,720 paid and R0 outstanding, with two stored tickets both `cancelled`.
- PayFast allocations: R1,100 / provider 337544887 on 30 October and R1,620 /
  provider 341807867 on 18 November 10:23:48.836 SAST.
- Audit records show reinstatement on 17 November 10:06:05.643 SAST and show
  transfer at 10:06:43.509. Ticket cancellation timestamps are 10:06:05.645.
- This is an established ticket-validity anomaly, distinct from missing payment
  notifications. Audit action names alone do not establish the intended ticket
  state, whether replacement delivery exists elsewhere, or a systemic code cause.
  The ITN helper reuses an existing ticket-code record; it is not safe to blindly
  reactivate cancelled tickets or rewrite their history based on this audit.
- Requires targeted ticket/reinstatement review and operational recovery after
  current identity/show/eligibility validation. No ticket was issued, reactivated
  or sent. Do not describe all paid bookings as fully fulfilled.

### Confirmation / Receipt Delivery Is A Separate Problem

- In the successful-payment booking cohort, 47 failed reservation-confirmation
  records and 40 failed payment-confirmation records exist. **78 of these 87
  failures** fall on 12-13 November, overlapping the independently documented
  Microsoft SMTP outage (see P0_MICROSOFT_365_OUTAGE_IMPACT_AUDIT_2026-11-13.md).
- Current sent-record comparison: **45 confirmed bookings have no sent booking
  confirmation**, **39 have no sent payment confirmation**, **37 lack both**,
  **47 lack either**. The separately cancelled late-payment booking above is
  excluded from these delivery counts. Failed ticket renders were not indicated
  by the specific render-failure marker in the inspected gap records.
- These are delivery-ledger gaps, not missing payment allocations. `sent` means
  provider handoff, not verified inbox delivery. A custom/manual delivery might
  exist under another communication type; do not blindly replay failed rows.
- Missing sent reservation confirmations:
  ZNG-934JWH, ZNG-Y2JCNH, ZNG-WMMRT9, ZNG-LW23W3, ZNG-GKVKBB,
  ZNG-PEFZSF, ZNG-VYJDBE, ZNG-UUZKHY, ZNG-7YEFDB, ZNG-PBJVBK,
  ZNG-6AXZHL, ZNG-3T5DY9, ZNG-26Y2AX, ZNG-SFDZLV, ZNG-PK6FJR,
  ZNG-LD5Y32, ZNG-L4HD58, ZNG-JHQ3TX, ZNG-W3T3RJ, ZNG-PLN3W3,
  ZNG-FLW6QJ, ZNG-NNYQWM, ZNG-UDU7LA, ZNG-7G559B, ZNG-7JCDPF,
  ZNG-RE9EUN, ZNG-YP65DJ, ZNG-W8SUR5, ZNG-3A6F8Z, ZNG-98HVA3,
  ZNG-WCWPZV, ZNG-JF7LBD, ZNG-NU2X5X, ZNG-FPPBKP, ZNG-B99S65,
  ZNG-HT5FKS, ZNG-E7UXJA, ZNG-UTEV2U, ZNG-TA6GL3, ZNG-D6NQJQ,
  ZNG-MZLT7M, ZNG-WAJYTU, ZNG-L3YNPS, ZNG-H4S54E, ZNG-YFEXH7.
- Receipt-only gaps with sent reservation confirmation: ZNG-B66H3W, ZNG-P9PYTK.
- Failures outside the documented outage need individual delivery/provider
  evidence; do not attribute them all to Microsoft or change SMTP credentials.
- The 14-day Vercel runtime-log query timed out (504). One narrowed one-day SMTP
  query returned one record with no excluded interval. Redacted extraction did
  not establish an exact SMTP error; no comprehensive 14-day runtime-log or
  current provider-outage conclusion is claimed.

## PayFast Official Incident Correlation

- Ongoing Aggregation MobiCred degradation began 17 November 22:53 SAST:
  https://payfast.statuspage.io/incidents/9b7wx7fc3dyk
- Aggregation ITN delays on 17 November 10:58-12:50 SAST, now resolved:
  https://payfast.statuspage.io/incidents/sv991rdmqzxw
- Official status history also lists CapitecPay / Instant EFT / Aggregation
  processing incidents on 16-17 November: https://payfast.statuspage.io/
- These overlap the investigation window but do not establish transaction-level
  causation. Theresa's 21 November attempt is outside the resolved 17 November
  callback window; her instrument is unknown. Gateway-only FNB SiD and encryption
  key notices are not automatically applicable to this Aggregation integration.
- Latest imported PayFast provider-history event is 1 October; no imported
  provider transaction evidence covers this 14-day period. The ledger cannot
  exclude successful captures for which no ITN was ever received.

## Escalation And Safe Recovery

1. Ask PayFast to trace Theresa using ZNG-YW2USY, exact attempt UUID above,
   21 November 18:47:28-30 SAST, ZAR7,710 gross. Request actual instrument,
   provider transaction ID, authorisation/capture/void state, failure reason,
   and ITN dispatch/retry timestamps and HTTP responses. No provider ID is
   available locally to supply. Confirm whether her reported 23 November action
   used this checkout or another reference/contact identity.
2. Other recent expired/no-callback examples for provider lookup (not independently
   reported banking failures): ZNG-PCFS9F (23 Nov 09:55:10 SAST, R4,630),
   ZNG-HYG7XV (22 Nov 22:51:07, R3,090), ZNG-WHS8GE (22 Nov 22:23:12, R12,890),
   ZNG-YTW266 (22 Nov 18:34:08, R2,730), ZNG-63CT6Y (22 Nov 18:03:04, R2,760),
   ZNG-HAL98K (22 Nov 17:24:56, R3,090). Selected instrument unknown in each.
3. Do not instruct a guest to retry while provider/bank outcome is unresolved.
   Never request passwords, OTPs, CVVs or full card details. Obtain only a
   redacted transaction trace and bank/payment-method identification if needed.
4. For verified paid bookings with email gaps, verify current valid tickets,
   booking identity and prior deliveries through existing Admin/Find My Booking
   controls. Any actual resend must be deliberate and separately authorised;
   this audit sent nothing. Do not ask a paid guest to pay again for an email gap.
5. For an unpaid expired hold, resolve provider status and current availability
   before using the existing booking recovery flow. Do not manually mark paid,
   revive an expired payment link or issue tickets based on app approval alone.

## Targeted Verification

- Seventeen existing tests passed: PayFast ITN reliability (3), managed payment
  links (10), Phase 65 exact-attempt reconciliation / Table Plan integrity (4).
- Production functions `prepare_payfast_checkout_attempt_v2` and
  `confirm_payfast_payment_core_v2` remain installed; prepare inserts a distinct
  attempt, confirmation accepts exact attempt identity. Definition MD5 values:
  `93f2a3fe8ed2a1f067de915f84e84b2a` and
  `8c6d1e663985f65ba4576df290c778e2`, respectively.
- Source continues signing custom_str3 and using the exact-attempt confirmation
  RPC. Provider-ID unique index remains installed; no safeguard weakened.
- No successful payment was manufactured, retried, reconciled or emailed in QA.
- No confirmed platform payment defect; no speculative fix/release performed.
  Provider trace, capacity/ticket exceptions and communication recovery remain open.

## New PayFast CSV Evidence: Timely Payments, Delayed Notifications

23 November 2026, focused read-only continuation. Earlier investigation lacked
the provider's actual November transaction times; the new file changes that
evidence boundary. No replay of previous broad 14-day investigation or browser QA.

Source: `/Users/kadendamon/Downloads/2026-11-23-Transaction_History_36090701.csv`,
SHA256 `8e7aaebbe2883c079f6d52144af9e8a719e5bef17503d0489381e821fa7818f1`.
Existing structured CSV parser reused locally; NO import into Production.
71 Funds Received payments /71 bookings, 17 Nov 07:20:02-21:38:24 SAST.

### Yolandi's Payment Was Before Expiry

CSV row 72 identifies original booking ZNG-X94SUT, PayFast 341736879, exact
checkout attempt 16f3e1a4-2a3f-41b2-b327-64737cc4d71f, Funds Received,
Credit Card, **17 Nov 07:27:27**, gross R6,170. Booking allocation R6,160 plus
R10 checkout transaction fee; CSV provider processing fee -R189.76 / merchant
net R5,980.24 are separate settlement fields, not a booking underpayment.

CSV Date has no embedded timezone. Applied supplied SAST interpretation and
existing import convention (+02:00). Independent alignment: 57 other provider
times match UTC-stored notification times within 0.774-2.178 seconds under that
interpretation; Yolandi's browser return at 07:27:35 is eight seconds after the
provider event. No two-hour UTC/SAST conversion bug found. This establishes the
provider's Funds Received time; bank authorisation time is not supplied separately.

Timeline SAST:

- 17 Nov 07:19:44.016: original persisted booking /30-minute hold begins.
- 07:19:45.256: exact checkout attempt created; redirect 07:19:46.033.
- **07:27:27: PayFast Funds Received**, 22m17s before deadline.
- 07:27:35.338: browser returned awaiting confirmation.
- 07:49:44.016: hold deadline; 07:50:40.857 SYSTEM cancels/releases reservation.
- **18 Nov 09:58:37.558: Vercel POST ingress**, request
  `swcsv-1794988717558-73b5bcb5450f`, `/api/payfast/itn`, response **200**.
- 09:58:37.927: first durable ITN receipt, provider 341736879, COMPLETE.
- 09:58:39.199: financial allocation recorded; receipt processed 09:58:39.447.
  All signature/source/merchant/amount/provider-validation checks passed.
- Existing capacity-review audit: 147 active /149 approved, four required,
  only two available. Payment preserved without unsafe automatic reinstatement.
  Later expressly authorised recovery remains confirmed with four valid tickets.

Elapsed provider Funds Received -> first durable notification **26h31m10.927s**;
receipt -> allocation **1.272s**, receipt processing **1.520s**. This was NOT a
customer payment the following morning, nor a day spent processing a received
notification inside Zingara.

### Cohort Reconciliation

One bounded read-only VALUES cohort joined exact booking references and indexed
provider receipt/payment identifiers. All 71 have COMPLETE/processed receipts,
one matching successful allocation each; allocation +R10 matches provider gross.
No missing receipt, rejected current receipt or allocation mismatch in this export.
Fourteen delayed by 22.399-26.631 hours; other 57 notifications within 2.178 seconds.
Delayed methods: eight Credit Card, five ApplePay, one GooglePay. Gross delayed
payments R88,333.75 is an observation, NOT lost/unallocated money or new debt.

All payment times below are **17 November**, notification times **18 November**,
all SAST. Every listed booking currently confirmed. "Expired in window" means
it was expired even though provider payment preceded its stored hold deadline;
it does not claim that every other transaction used a new public seat hold.

| Booking | PayFast ID | Provider Funds Received | First durable notification | Expired despite payment within hold |
| --- | --- | --- | --- | --- |
| ZNG-LQY5ZS | 341736411 | 07:20:02 | 09:57:55.337 | Yes |
| ZNG-X94SUT | 341736879 | 07:27:27 | 09:58:37.927 | Yes |
| ZNG-849V7E | 341738089 | 07:28:57 | 09:58:48.394 | Yes |
| ZNG-C3W7LV | 341768807 | 09:36:13 | 09:42:03.401 | Yes |
| ZNG-BBDTL6 | 341774413 | 09:56:08 | 09:44:30.220 | Yes |
| ZNG-VJKAY7 | 341781903 | 10:20:19 | 10:04:47.576 | Yes |
| ZNG-373JZB | 341794415 | 11:01:45 | 10:12:53.850 | No expiry recorded |
| ZNG-W8VHMY | 341795811 | 11:08:49 | 10:14:31.069 | Yes |
| ZNG-LR3KMB | 341801799 | 11:27:22 | 10:18:25.288 | No hold/expiry recorded |
| ZNG-DVGVX9 | 341804475 | 11:37:42 | 10:20:24.556 | Yes |
| ZNG-78QNTW | 341806949 | 11:47:15 | 10:22:09.776 | No hold/expiry recorded |
| ZNG-6MGLG2 | 341807867 | 11:56:29 | 10:23:47.549 | No expiry recorded for this payment |
| ZNG-26SYD8 | 341808839 | 11:59:07 | 10:24:20.206 | Yes |
| ZNG-URU559 | 341810017 | 12:00:37 | 10:24:33.568 | Yes |

Ten premature-from-provider-perspective expiries, including Yolandi. All fourteen
notifications processed within 2.872 seconds of first receipt. Funding methods
and interleaved near-instant transactions contradict a blanket MobiCred cause or
complete application outage. No assertion that every affected ticket/email is
fulfilled from current confirmed status alone; Yolandi's four tickets separately
verified unchanged. Cohort is this supplied day/export, not all merchant history.

### Logs, Safeguards And Remaining Cause Gap

Bounded historical Vercel log query covered 17 Nov 07:15-12:15 SAST for the
notification route; returned successful HTTP 200 callbacks for other bookings,
with `url.parse` deprecation warnings. An error-level log warning is NOT itself
a failed webhook. Separate 40-second query around Yolandi's 18 Nov receipt
confirms COMPLETE/valid/200 and capacity_review, not signature rejection or a
payment save exception. No earlier stored receipt or rejected ITN for her
provider ID. No new notification POST was sent by this investigation.

Receipt logging occurs before signature/merchant/source/server validation, so
ordinary validation rejections should leave a durable receipt. But the existing
durable receipt starts only after config/service setup/body read: network/TLS,
firewall/routing, pre-handler failures or failure to persist the first receipt
cannot be ruled out solely from absence of that receipt. Runtime observations
are not a complete packet trace or a guarantee about all CDN/firewall attempts.

Yolandi's receipt attempt_count=1; several others have 2-3 arrivals close together
on 18 November. These count persisted identical-body arrivals, not PayFast's
unobserved dispatch attempts. Actual **first notification SEND time, original
URL and delivery/retry results are absent from the CSV and local ITN evidence**.
Cannot prove provider first sent next day, nor falsely clear every pre-handler
platform boundary. Confirmed notification/recognition gap precedes application
receipt; exact delivery root cause and fault ownership remain unresolved.

Official provider acknowledgement:
https://payfast.statuspage.io/incidents/sv991rdmqzxw, posted 17 Nov 10:58,
resolved 12:50 SAST, describes Aggregation notification delays. Relevant to
escalation, but published times do not prove this transaction's onset/dispatch
and cannot alone explain 07:27 -> next-day delivery. MobiCred report posted
22:53 on 17 Nov is not the instrument shown in these transactions.

Phase 65 hashes freshly verified unchanged: prepare
`93f2a3fe8ed2a1f067de915f84e84b2a`, confirmation
`8c6d1e663985f65ba4576df290c778e2`. PayFast provider-transaction unique index
still installed; exact-attempt and duplicate guards untouched. Existing prior
17 targeted-test evidence reused, not rerun for unchanged code. No new code
defect confirmed; no speculative fix, commit, push, deployment or financial edit.

### Required Next Evidence / Hannah Explanation

Ask PayFast for transaction 341736879 and the other 13 IDs: provider payment
completion, original notification URL/time, every dispatch/retry, HTTP status/body
and delivery failure reason. Compare Yolandi and neighbouring delayed transactions
341736411/341738089 with normal near-instant controls ZNG-GRRH7A 07:36:22 and
ZNG-YY268R 07:42:34 on 17 Nov.
Do not send or trigger resends as QA. With dispatch times/HTTP results, correlate
specific ingress request IDs and determine whether a targeted application/network
correction is justified. Do not lengthen holds or bypass capacity speculatively.

For Hannah: "Yolandi paid at 07:27, within her 30-minute booking window. The
payment confirmation only reached our system the next morning, so her seats
had already been released. We found 13 other delayed notifications in the same
PayFast report. All 14 bookings are now confirmed. We need PayFast's delivery
history to establish why those confirmations arrived late; it wasn't a delay
in our system recording the payment once the notification arrived."

Private evidence: `local-evidence/payfast-notification-cohort-2026-11-23.json`,
read-only cohort script and `payfast-Yolandi-receipt-runtime-2026-11-23.jsonl`.
CSV unchanged; no import, real booking/payment/ticket/communication mutation,
credential change, browser QA or Frontend 2.0 work. Yolandi remains confirmed,
four guests/four valid tickets, R6,160 paid /R0 outstanding.

## Full Merchant History Reconciliation - 23 November 2026

READ-ONLY AUDIT COMPLETE. This section expands the earlier 17 November cohort;
it does not replace or alter earlier evidence. No remediation authorised here.

### Scope And Evidence

- Source: `/Users/kadendamon/Downloads/2026-11-23-Transaction_History_36090701 (1).csv`.
  SHA-256 `e7084e7e36e1d7fd084e549e6131f74d97f201547389f812632a7fc007cd3d42`.
- 5,360 rows: 5,284 Funds Received, 24 Funds Received (Reversal), 52 Payouts.
  All ZAR; successful payments span 1 September 10:15:48 to 23 November
  17:46:12 SAST. Payouts are merchant withdrawals, not customer failures.
  This export does not enumerate failed/abandoned payment attempts.
- Reused existing CSV row parser, without its ZNG-only filtering: includes all
  12 successful DP-reference imported payments. 5,039 source booking references.
- Fourteen sequential exact-ID batches of at most 400, explicit READ ONLY
  transactions and 25-second statement timeout. Production snapshots
  23 November 16:22:37.988-16:23:24.233 UTC /18:22:37-18:23:24 SAST.
  One subsequent targeted query covered 84 exception references, cancellation
  audit evidence, refunds, provider reversal events and authorised reallocations.
- Private evidence: `local-evidence/full-payfast-audit-2026-11-23.json`,
  `full-payfast-audit-summary-2026-11-23.json` and
  `full-payfast-exception-history-2026-11-23.json`; read-only extraction scripts
  retained beside them. No customer contact details exported in the report.

### Matching And Financial Integrity

- All 5,284 distinct successful provider IDs match exactly one recorded payment
  allocation. Zero unmatched IDs, missing source bookings or duplicate provider
  allocation rows. All gross amounts reconcile to allocated amount plus checkout
  fee at cent precision. Zero current paid-plus-balance-versus-total discrepancies
  or current overpaid bookings in this cohort. Successful export allocations do
  not exceed the corresponding booking's recorded amount paid.
- One different recipient reference is an approved transfer, not misallocation:
  provider 335149581, R4,410 gross/R4,400 booking value, ZNG-XD6ABJ to ZNG-759ZR8;
  management-approved reallocation recorded 29 October 13:56:25 SAST. Existing
  Norman recovery migration/evidence agrees. Multiple distinct deposit/balance
  payments are not automatically duplicate charges.
- This proves allocation matching, not a complete external accounting, bank
  settlement, chargeback or refund-entitlement audit.

### Notification Delays And Premature Expiry

- 3,315 successful transactions have durable COMPLETE receipts, all processed.
  Of these, 3,299 arrive within five minutes; 16 exceed five minutes. The other
  1,969 historical payments still match allocations but predate retained receipt
  coverage (latest source payment without receipt 8 October 17:30:10 SAST).
  Their notification latency is unknown, not evidence of missing payment.
- Delay means provider payment time to first durable COMPLETE receipt, not
  receipt-to-processing time or proof of PayFast's first send time.
- Previous 14 delayed payments on 17 November remain confirmed; two additional
  cases on 21 November show this was not limited to the earlier day's export.
  Methods across all 16: Credit Card 8, ApplePay 6, GooglePay 1, Zapper 1.
  No basis to attribute these to MobiCred.

| Additional booking | Provider ID | Paid SAST | First receipt SAST | Delay | Gross / booking value | Current fulfilment |
| --- | --- | --- | --- | --- | --- | --- |
| ZNG-NQ5S4A | 342677641 | 21 Nov 18:47:33 | 23 Nov 12:40:18 | 41.88 h | R7,210 / R7,200 | Confirmed, fully paid, 5 valid individual tickets; 13 Dec |
| ZNG-WDU462 | 342675217 | 21 Nov 18:26:06 | 23 Nov 12:41:39 | 42.26 h | R5,770 / R5,760 | Confirmed, fully paid, 1 valid group ticket for 4 guests; 19 Dec |

- Twelve timely payments first reached durable receipt logging after their hold
  deadline and their bookings expired. Including historical ZNG-2WTFSB gives
  13 actual expiries despite provider payment before the initial hold deadline:
  ZNG-NQ5S4A, ZNG-WDU462, ZNG-URU559, ZNG-26SYD8, ZNG-DVGVX9, ZNG-W8VHMY,
  ZNG-VJKAY7, ZNG-BBDTL6, ZNG-C3W7LV, ZNG-849V7E, ZNG-X94SUT, ZNG-LQY5ZS,
  ZNG-2WTFSB. All are now confirmed. The historical case has no durable receipt,
  so the same delivery mechanism is not established for it.
- All 16 delayed-notification bookings now have usable ticket entitlements.
  Existing group-ticket bookings must not be misclassified as missing tickets
  merely because one ticket covers multiple guests. No future confirmed paid
  booking without a usable ticket was identified in this export cohort.
- Delivery ownership remains unproven: provider dispatch/retry times and ingress
  evidence are needed. No speculative code correction, resend or retry performed.

### Provider Reversals: Confirmed Structured Reconciliation Gap

All 24 reversals pair with original source payments; gross total R127,915.
ZNG-DRHB7L (R6,060) and ZNG-J4YHPC (R2,730) already have imported structured
reversal records and zero current paid balances. The following 22 do not have
corresponding provider-reversal events or completed local refund records, while
the original allocations remain recorded. Gross R119,125; booking value
R118,905; difference R220 is the 22 original R10 checkout fees. These are provider
reversals, not evidence that another refund should be issued. External accounting
or manual settlement may exist and was not inferred from absence of local rows.

| Booking | Provider-reversed gross | Original booking allocation | Future show, if applicable |
| --- | ---: | ---: | --- |
| ZNG-K4UJS7 | R1,110 | R1,100 | - |
| ZNG-LTGP8X | R3,310 | R3,300 | 5 Dec |
| ZNG-AP5J7K | R22,960 | R22,950 | - |
| ZNG-FT6HRB | R3,310 | R3,300 | - |
| ZNG-WHVT7Y | R5,450 | R5,440 | - |
| ZNG-RGFUQ2 | R4,410 | R4,400 | - |
| ZNG-98HMMG | R5,450 | R5,440 | - |
| ZNG-H9KSYB | R6,810 | R6,800 | - |
| ZNG-UDSZPZ | R6,170 | R6,160 | - |
| ZNG-WZ3UZW | R3,090 | R3,080 | - |
| ZNG-K49BEP | R12,250 | R12,240 | 23 Dec |
| ZNG-TF4LCP | R6,170 | R6,160 | - |
| ZNG-BPW92Y | R1,660 | R1,650 | 25 Nov |
| ZNG-BSN78Q | R10,405 | R10,395 | - |
| ZNG-56FD3H | R1,110 | R1,100 | - |
| ZNG-TS2P8F | R2,510 | R2,500 | - |
| ZNG-GVMML5 | R3,860 | R3,850 | 11 Dec |
| ZNG-9MYZ22 | R1,110 | R1,100 | 26 Nov |
| ZNG-Q5R54V | R9,730 | R9,720 | - |
| ZNG-DTJBU4 | R1,110 | R1,100 | - |
| ZNG-MSK9QA | R2,510 | R2,500 | - |
| ZNG-CAMQBK | R4,630 | R4,620 | - |

### Intentional Cancellations And Other Exceptions

66 source bookings remain cancelled with positive historical paid amounts:
19 future and 47 past. All 66 have successful explicit guest/staff cancellation
audit evidence; none establishes an unresolved automatic payment-expiry case.
Five future cancellations are in the reversal table above. The following 14
have neither an export reversal nor completed local refund record. Accounts
must establish applicable forfeiture/refund/transfer or external settlement;
absence of such a record is not proof of money owed or a failed confirmation.

| Booking | Recorded paid | Show date 2026 |
| --- | ---: | --- |
| ZNG-5JKZK3 | R5,760 | 29 Nov |
| ZNG-JRNYL9 | R12,240 | 13 Dec |
| ZNG-YE8H6E | R5,440 | 12 Dec |
| ZNG-8G667F | R3,080 | 13 Dec |
| ZNG-7XS43H | R6,600 | 6 Dec |
| ZNG-AHMNYT | R3,300 | 25 Nov |
| ZNG-564SUS | R6,160 | 6 Dec |
| ZNG-YPEMCP | R3,300 | 26 Nov |
| ZNG-JU4QJC | R2,200 | 22 Dec |
| ZNG-92UEZR | R2,720 | 10 Dec |
| ZNG-2546HN | R7,700 | 4 Dec |
| ZNG-Q72ZXS | R1,100 | 19 Dec |
| ZNG-FPV4JM | R1,100 | 28 Nov |
| ZNG-YYQDZS | R2,200 | 23 Dec |

- ZNG-2WTFSB: historical 11 October show; R2,720 paid, R0 outstanding,
  confirmed, zero ticket rows. Provider payment 28 September 20:04:32 SAST,
  hold deadline 20:33:57, expiry 20:35. No durable notification evidence;
  historical processed_at alone cannot prove when the platform first knew.
  Review past entitlement history; no current admission emergency established.
- ZNG-DTMB3B: historical 2 October show; R9,180 paid, R1,360 outstanding,
  seven guests/six usable individual tickets. Rasmus increased guests 6 to 7
  on 25 September 11:37:37 SAST; added guest remains unpaid. This is not
  established as a successful paid entitlement that failed to issue.
- ZNG-6YHM7B: cancelled 3 October show, R5,760 recorded paid; guest cancellation
  for funeral. Two R5,770 refund requests on 9 November failed, neither completed,
  and no provider reversal in export. Accounts must confirm external settlement
  and entitlement before any retry. Two failed requests are not two paid refunds.
- ZNG-TF4LCP had four failed local refund attempts but a subsequent R6,170
  provider reversal is present. Do not retry on the basis of failed statuses.

### Outcome And Recommended Actions

1. No confirmed involuntary future paid booking without valid entitlement found.
   Do not reinstate intentionally cancelled bookings or issue tickets as QA.
2. Accounts should reconcile the 22 proven provider reversals against structured
   records, prioritising the five future-show references, and check the 14 other
   future cancellation outcomes plus the failed-refund case separately.
3. Escalate all 16 delayed IDs, including the two new 21 November cases, for
   actual PayFast dispatch/retry/HTTP traces. Clustering on two dates means the
   earlier 14 were not isolated, but does not establish universal payment failure
   or prove provider fault. Older notification latency remains unmeasurable.
4. No new code defect is proven by this audit. Existing Phase 65/idempotency
   evidence reused; no repeated browser QA or tests for unchanged code.

No app code, migrations, fixes, import, booking/payment/ticket/customer changes,
communications, commit, push or deployment. Frontend 2.0 and all prior work
preserved. Only local evidence and established Markdown records updated.

## 26 November: ZNG-XQU79F Authorised Unpaid Reinstatement

STATUS: ORIGINAL BOOKING RESTORED; PAYMENT AND PHYSICAL TABLE PLACEMENT OUTSTANDING.

The current user explicitly authorises the existing booking's recovery and confirms
Hannah has no verified payment receipt yet. Superseding instruction:keep unpaid,
reserve two places,prevent repeat expiry,no new charge or paid tickets. This is a
specific authorised operational action,not a new platform phase or policy change.

### Confirmed Payment Trace (SAST,26 November)

- 12:39:01:original public booking created,Johannesburg23December17:00,GoldenCircle2,
  total3080,purchaser/attending guest separately retained.
- 12:39:02:server prepares PayFast checkout successfully(200). Pending checkout row
  records3080 booking value+10 fee=3090 gateway gross. The earlier zero reservation
  placeholder and this pending attempt are NOT received payments or a double charge.
- 12:39:03:browser records redirect to PayFast. No recorded browser return,
  provider transaction ID,successful allocation or ITN receipt. No failed/rejected/
  retryable notification for this reference or checkout payment identity was found.
- 13:09:01:original30-minute hold deadline. 13:09:14:SYSTEM cancels/archives because
  no successful payment was recorded. Hannah's later open/close edit locks caused
  no booking/payment change. No tickets or customer communication had been issued.

This establishes Zingara's recorded lifecycle,not whether the bank debited the
customer or PayFast captured funds. No receipt is available,as the user confirms;
provider payment/method/dispatch times and cause of absent notification are unknown.
Do not describe the pending3080 as collected or blame PayFast/bank/Zingara without
provider evidence. No payment was retried,replayed,manually invented or marked paid.

### Actual Authorised Recovery And Verification

Existing `preview_booking_reinstatement` returned READY,GoldenCircle83/120,
37 available and35 after recovery. Verified existing Kaden profile/auth identity,
not a guessed staff name. `reinstate_released_booking_atomic` ran with original
revision,stable idempotency key,actor identity,capacity and protected-money checks.
Function drift and competing edit-lock checks preceded execution. No new RPC,
application workflow,migration,capacity exception or direct financial rewrite.

Committed26Nov21:33:51 SAST:original booking confirmed,archive removed,2 guests,
total3080,paid0,outstanding3080,payment_status pending_payment. All other booking
fields,purchaser/attendee,original hold evidence,payment rows and show tables were
asserted unchanged in the atomic transaction. Existing audit/lifecycle mechanisms
record the authorised action. Auditcebb3879-49cb-49ab-9faa-fc601276069a,
requestauthorised-XQU79F-unpaid-recovery-20261126;one successful reinstatement only.
The local first attempt rolled back entirely on a verification SQL alias ambiguity;
the corrected local verification completed once. This was not an application fault.

Actual installed `expire_public_booking_hold` returned expired=false,idempotent=true
after recovery. Post-commit readback confirms retained expired-hold evidence and
confirmed status exclude this booking from due public hold expiry. No repeated
expiry window was created. Installed confirmation core recognises unarchived
bookings when a future genuine validated notification arrives;existing provider
identity/idempotency and ticket/notification guards remain. No synthetic callback
or payment was submitted to Production to test this.

Two GoldenCircle entitlements are now reserved:active85/approved120,remaining35,
no capacity increase. Physical assignable capacity is currently0;existing tables
are occupied or unconfigured. Leave table_idnull in existing Floor assignment
workflow rather than assign a virtual table as a false physical guarantee,displace
guests or invent seats. Hannah/BoxOffice must complete physical placement.

Final verification:payment rows2 unchanged,valid tickets0,communications0,
reinstatement audits1;Carla remains attending guest,Asher remains purchaser.
No paid confirmation or ticket sent. Hannah should obtain customer proof and
check the original PayFast attempt before requesting any additional payment.
Only after genuine successful payment should existing payment/ticket/confirmation
workflows proceed;never treat customer proof alone as a validated ITN or charge twice.

### Related Cases And Scope

ONE bounded read-only14-day query found no other future booking with recorded
successful PayFast payment still cancelled following public checkout expiry.
That does not prove all unknown/abandoned checkouts were unpaid or identify bank
debits without provider evidence. Earlier16 delayed-payment findings remain dated
evidence,not proof this current case has the same external cause. No new platform
defect confirmed. Three existing focused ITN reliability/validation/idempotency/fee
tests pass;Phase65 evidence reused. No app change or deployment necessary.

Private local evidence:XQU79F-before.json,XQU79F-payment-and-capacity.json,
XQU79F-context.json,XQU79F-notification-safeguards.json,
XQU79F-authorised-recovery-result.json,XQU79F-final-verification.json.
Existing checkpoints,prior uncommitted documentation and Frontend2 untouched.
