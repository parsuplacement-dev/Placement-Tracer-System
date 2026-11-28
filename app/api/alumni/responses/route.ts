import { NextResponse } from "next/server";

import { getCurrentUser, requireRole } from "@/lib/auth";
import { needsSignupName } from "@/lib/auth/signup-name";
import {
  getFormResponseDocuments,
  listFormResponsesByUser,
} from "@/lib/repositories/form-responses.repository";
import {
  getOpenStudyByFormSlug,
  getStudyContext,
} from "@/lib/repositories/forms.repository";
import { ROLES } from "@/types";

export async function GET() {
  let user: Awaited<ReturnType<typeof getCurrentUser>>;
  try {
    user = await getCurrentUser();
  } catch (error) {
    console.error("Failed to authenticate alumni response request:", error);
    return NextResponse.json(
      { success: false, message: "Could not verify your session." },
      {
        status: 500,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }

  if (!user) {
    return NextResponse.json(
      { success: false, message: "Authentication is required." },
      {
        status: 401,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }

  if (needsSignupName(user)) {
    return NextResponse.json(
      { success: false, message: "Complete your account setup first." },
      {
        status: 403,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }

  try {
    requireRole(user, [ROLES.ALUMNI]);
  } catch {
    return NextResponse.json(
      { success: false, message: "This response is available to alumni only." },
      {
        status: 403,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }

  try {
    const [openContext, previousResponses] = await Promise.all([
      getOpenStudyByFormSlug("graduate-tracer"),
      listFormResponsesByUser(user.id),
    ]);
    const response = openContext
      ? (previousResponses.find(
          (item) => item.studyPeriodId === openContext.study.id,
        ) ?? null)
      : (previousResponses[0] ?? null);
    const [context, documents] = await Promise.all([
      openContext ??
        (response ? getStudyContext(response.studyPeriodId) : null),
      response ? getFormResponseDocuments(response.id) : [],
    ]);

    return NextResponse.json(
      {
        success: true,
        data: {
          userId: user.id,
          context,
          response,
          documents,
        },
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("Failed to load alumni responses:", error);
    return NextResponse.json(
      { success: false, message: "Failed to load your tracer response." },
      {
        status: 500,
        headers: { "Cache-Control": "private, no-store" },
      },
    );
  }
}
