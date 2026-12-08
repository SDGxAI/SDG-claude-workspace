import { randomBytes } from "crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentProfile } from "@/lib/auth";
import { DROPBOX_STATE_COOKIE, dropboxApp, dropboxAuthorizeUrl, dropboxRedirectUri } from "@/lib/dropboxApi";

export const dynamic = "force-dynamic";

/** Startet die Freigabe bei Dropbox – nur für Admins. */
export async function GET(request: NextRequest) {
  const origin = request.nextUrl.origin;
  const me = await getCurrentProfile();
  if (!me) return NextResponse.redirect(`${origin}/login`);
  if (!me.is_admin) return NextResponse.redirect(`${origin}/projects`);
  const app = dropboxApp();
  if (!app) return NextResponse.redirect(`${origin}/admin/dropbox`);

  const state = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(dropboxAuthorizeUrl(app, dropboxRedirectUri(origin), state));
  res.cookies.set(DROPBOX_STATE_COOKIE, state, {
    httpOnly: true,
    secure: origin.startsWith("https:"),
    sameSite: "lax",
    path: "/api/dropbox",
    maxAge: 600,
  });
  return res;
}
