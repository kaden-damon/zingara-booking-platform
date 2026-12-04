import {
  defaultWorkflowConfigurations,
  isHttpsUrl,
  loadWorkflowConfigurations,
  renderConfiguredWorkflowEmail,
  saveWorkflowConfigurations,
  type AutomatedWorkflowConfiguration,
  type AutomatedWorkflowKey,
} from "@/lib/workflows/automatedWorkflows";
import {
  getAdminRoleFromName,
  requireActiveStaff,
} from "@/lib/supabase/serverAdmin";
import { recordAuditEvent } from "@/lib/supabase/serverAudit";
import { loadServerVenueSettings } from "@/lib/supabase/serverVenueSettings";
import { getAttendancePreviewLinks } from "@/lib/attendance/attendanceTokens";
import { getSouthAfricaOperationalDate } from "@/lib/operationsData";
import { sendZingaraEmail } from "@/lib/email/smtp";
import {
  claimOneTimeEmailCommunication,
  completeClaimedEmailCommunication,
} from "@/lib/email/communicationIdempotency";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const preShowTestRecipient = "kaden@kaden.co.za";
const preShowTestSubject = "TEST — Zingara Pre-Show Reminder";

function getStaffRole(
  staffProfile: NonNullable<
    Awaited<ReturnType<typeof requireActiveStaff>>["staffProfile"]
  >,
) {
  const role = Array.isArray(staffProfile.roles)
    ? staffProfile.roles[0]
    : staffProfile.roles;

  return getAdminRoleFromName(role?.name);
}

function isWorkflowKey(value: string): value is AutomatedWorkflowKey {
  return value === "pre_show_reminder" || value === "post_show_review";
}

function normaliseConfiguration(
  input: Partial<AutomatedWorkflowConfiguration>,
  existing: AutomatedWorkflowConfiguration,
  nowIso: string,
) {
  const workflowKey = input.workflowKey ?? existing.workflowKey;

  if (!isWorkflowKey(workflowKey)) {
    throw new Error("Unknown workflow key.");
  }

  const enabled = Boolean(input.enabled);
  const timingOffsetDays = Number(input.timingOffsetDays);
  const subject = String(input.subject ?? existing.subject).trim();
  const body = String(input.body ?? existing.body).trim();
  const capeTownReviewUrl = String(input.capeTownReviewUrl ?? "").trim();
  const johannesburgReviewUrl = String(
    input.johannesburgReviewUrl ?? "",
  ).trim();

  if (!subject || !body) {
    throw new Error("Workflow subject and body are required.");
  }

  if (!Number.isInteger(timingOffsetDays)) {
    throw new Error("Workflow timing must be a whole number of days.");
  }

  if (workflowKey === "pre_show_reminder" && timingOffsetDays !== 1) {
    throw new Error("Pre-show reminders must remain scheduled 24 hours before the performance.");
  }

  const minDays = 1;
  const maxDays = workflowKey === "post_show_review" ? 7 : 30;

  if (timingOffsetDays < minDays || timingOffsetDays > maxDays) {
    throw new Error(`Workflow timing must be between ${minDays} and ${maxDays} days.`);
  }

  if (!isHttpsUrl(capeTownReviewUrl) || !isHttpsUrl(johannesburgReviewUrl)) {
    throw new Error("Review URLs must be valid https URLs.");
  }

  return {
    ...existing,
    activatedAt:
      !existing.enabled && enabled ? nowIso : enabled ? existing.activatedAt : null,
    body,
    capeTownReviewUrl,
    enabled,
    johannesburgReviewUrl,
    subject,
    timingOffsetDays,
    workflowKey,
  };
}

type WorkflowAuditShape = {
  activatedAt: string | null;
  capeTownReviewUrl: string;
  enabled: boolean;
  johannesburgReviewUrl: string;
  subject: string;
  timingOffsetDays: number;
  workflowKey: AutomatedWorkflowKey;
};

function auditShape(config: AutomatedWorkflowConfiguration): WorkflowAuditShape {
  return {
    activatedAt: config.activatedAt,
    capeTownReviewUrl: config.capeTownReviewUrl ? "configured" : "",
    enabled: config.enabled,
    johannesburgReviewUrl: config.johannesburgReviewUrl ? "configured" : "",
    subject: config.subject,
    timingOffsetDays: config.timingOffsetDays,
    workflowKey: config.workflowKey,
  };
}

export async function GET(request: Request) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient || !auth.staffProfile) {
    return auth.error;
  }

  const role = getStaffRole(auth.staffProfile);

  if (role !== "super-admin") {
    return Response.json(
      { error: "Automated workflow configuration is restricted to Super Admin." },
      { status: 403 },
    );
  }

  try {
    const workflows = await loadWorkflowConfigurations(auth.serviceClient);

    return Response.json({ workflows });
  } catch (error) {
    console.error("[Zingara Workflows] Failed to load workflow config", error);

    return Response.json(
      { error: "Workflow configuration could not be loaded." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient || !auth.staffProfile) {
    return auth.error;
  }

  if (getStaffRole(auth.staffProfile) !== "super-admin") {
    return Response.json(
      { error: "Automated workflow configuration is restricted to Super Admin." },
      { status: 403 },
    );
  }

  try {
    const body = (await request.json()) as {
      action?: "preview" | "send-test";
      workflow?: Partial<AutomatedWorkflowConfiguration>;
    };
    const existing = await loadWorkflowConfigurations(auth.serviceClient);
    const workflowKey = body.workflow?.workflowKey;
    const current = existing.find((workflow) => workflow.workflowKey === workflowKey);

    if (!workflowKey || !current) {
      return Response.json({ error: "Choose a valid workflow to preview." }, { status: 400 });
    }

    const configuration = normaliseConfiguration(
      body.action === "send-test" ? current : body.workflow ?? current,
      current,
      new Date().toISOString(),
    );
    const applicationOrigin = (
      process.env.NEXT_PUBLIC_SITE_URL ??
      process.env.NEXT_PUBLIC_APP_URL ??
      new URL(request.url).origin
    ).replace(/\/$/, "");
    const reviewUrl = `${applicationOrigin}/review/preview`;
    const venueSettings = await loadServerVenueSettings(auth.serviceClient);
    const preview = await renderConfiguredWorkflowEmail({
      attendanceLinks:
        configuration.workflowKey === "pre_show_reminder"
          ? getAttendancePreviewLinks(applicationOrigin)
          : undefined,
      booking: {
        amount_paid: 3080,
        archived_at: null,
        balance_outstanding: 0,
        booking_reference: "ZNG-7K4P2Q",
        booking_status: "confirmed",
        customer_id: "workflow-preview",
        guest_count: 2,
        id: "workflow-preview",
        payment_status: "fully_paid",
        section: "Private Booths",
        show_id: "workflow-preview",
        table_id: null,
        total_amount: 3080,
      },
      configuration,
      recipientName: body.action === "send-test" ? "Kaden" : "Sample Guest",
      reviewUrl,
      show: {
        date: getSouthAfricaOperationalDate(),
        id: "workflow-preview",
        name: "The Royal Countess",
        status: "active",
        time: "19:30:00",
        venue: "cape-town",
      },
      venueSettings,
    });

    if (body.action === "send-test") {
      if (configuration.workflowKey !== "pre_show_reminder") {
        return Response.json(
          { error: "Only the Pre-Show Reminder supports this test." },
          { status: 400 },
        );
      }

      const { data: existingTest, error: existingTestError } = await auth.serviceClient
        .from("communications")
        .select("id,status,sent_at")
        .is("batch_id", null)
        .eq("channel", "email")
        .eq("subject", preShowTestSubject)
        .eq("type", "show_reminder")
        .in("status", ["sending", "sent"])
        .maybeSingle();

      if (existingTestError) throw existingTestError;
      if (existingTest) {
        return Response.json({
          alreadySent: true,
          sentAt: existingTest.sent_at,
          subject: preShowTestSubject,
        });
      }

      const claim = await claimOneTimeEmailCommunication(auth.serviceClient, {
        batch_id: null,
        booking_id: null,
        channel: "email",
        created_by: null,
        customer_id: null,
        message: preview.message,
        show_id: null,
        subject: preShowTestSubject,
        type: "show_reminder",
      });

      if (!claim) {
        return Response.json({ alreadySent: true, subject: preShowTestSubject });
      }

      const delivery = await sendZingaraEmail({
        attachments: preview.attachments,
        html: preview.html,
        message: preview.message,
        sender: "review",
        subject: preShowTestSubject,
        to: preShowTestRecipient,
      });

      if (!delivery.ok) {
        await auth.serviceClient
          .from("communications")
          .update({ status: "failed" })
          .eq("id", claim.id)
          .eq("status", "sending");
        throw new Error(delivery.error);
      }

      const completed = await completeClaimedEmailCommunication(
        auth.serviceClient,
        claim.id,
        {
          message: preview.message,
          status: "sent",
          subject: preShowTestSubject,
        },
      );

      return Response.json({
        alreadySent: false,
        sentAt: completed.sent_at,
        subject: preShowTestSubject,
      });
    }

    const previewHtml = preview.attachments.reduce(
      (html, attachment) =>
        html.replaceAll(
          `cid:${attachment.cid}`,
          `data:${attachment.contentType ?? "application/octet-stream"};base64,${attachment.content.toString("base64")}`,
        ),
      preview.html,
    );

    return Response.json({
      body: previewHtml,
      from: `${preview.from.name} <${preview.from.address}>`,
      subject: preview.subject,
      title:
        configuration.workflowKey === "post_show_review"
          ? "Post-Show Review Request"
          : "Pre-Show Reminder",
    });
  } catch (error) {
    console.error("[Zingara Workflows] Failed to render workflow preview", error);
    return Response.json({ error: "Workflow preview could not be rendered." }, { status: 400 });
  }
}

export async function PUT(request: Request) {
  const auth = await requireActiveStaff(request);

  if (auth.error || !auth.serviceClient || !auth.staffProfile) {
    return auth.error;
  }

  const role = getStaffRole(auth.staffProfile);

  if (role !== "super-admin") {
    return Response.json(
      { error: "Automated workflow configuration is restricted to Super Admin." },
      { status: 403 },
    );
  }

  try {
    const body = (await request.json()) as {
      workflows?: Partial<AutomatedWorkflowConfiguration>[];
    };
    const existing = await loadWorkflowConfigurations(auth.serviceClient);
    const existingByKey = new Map(
      existing.map((configuration) => [
        configuration.workflowKey,
        configuration,
      ]),
    );
    const nowIso = new Date().toISOString();
    const workflows = defaultWorkflowConfigurations.map((defaultConfig) => {
      const incoming = body.workflows?.find(
        (configuration) =>
          configuration.workflowKey === defaultConfig.workflowKey,
      );
      const current = existingByKey.get(defaultConfig.workflowKey) ?? defaultConfig;

      return normaliseConfiguration(incoming ?? current, current, nowIso);
    });
    const saved = await saveWorkflowConfigurations(
      auth.serviceClient,
      workflows,
      auth.user?.id ?? null,
    );

    await Promise.all(
      saved.map((workflow) => {
        const before = existingByKey.get(workflow.workflowKey);
        const beforeShape = before
          ? auditShape(before)
          : ({} as Partial<WorkflowAuditShape>);
        const afterShape = auditShape(workflow);
        const changedFields = (Object.keys(afterShape) as Array<
          keyof WorkflowAuditShape
        >).filter(
          (field) =>
            JSON.stringify(beforeShape[field]) !==
            JSON.stringify(afterShape[field]),
        );

        if (changedFields.length === 0) {
          return Promise.resolve();
        }

        return recordAuditEvent(
          auth.serviceClient!,
          auth.staffProfile,
          auth.user,
          {
            action: "workflow_configuration_updated",
            afterValues: afterShape,
            beforeValues: beforeShape,
            changedFields,
            entityReference: workflow.workflowKey,
            entityType: "workflow",
            outcome: "success",
            request,
            sourceArea: "Automated Workflows",
          },
        );
      }),
    );

    return Response.json({ workflows: saved });
  } catch (error) {
    console.error("[Zingara Workflows] Failed to save workflow config", error);

    return Response.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Workflow configuration could not be saved.",
      },
      { status: 400 },
    );
  }
}
