import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { backendFetch } from "@/app/lib/backend";
import { SESSION_COOKIE } from "@/app/lib/session";

// Streams a before/after job photo from the backend. The browser can't send
// the JWT itself (it's in an httpOnly cookie), so this route attaches it. The
// backend decides who may see it: the customer, the technician or an admin.
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; photoId: string }> },
) {
  const { id, photoId } = await params;
  if (!/^\d+$/.test(id) || !/^\d+$/.test(photoId)) {
    return NextResponse.json({ message: "Not found." }, { status: 404 });
  }

  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) {
    return NextResponse.json({ message: "Not signed in." }, { status: 401 });
  }

  const upstream = await backendFetch(`/bookings/${id}/photos/${photoId}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!upstream.ok || !upstream.body) {
    return NextResponse.json({ message: "Photo not available." }, { status: upstream.status || 502 });
  }

  return new NextResponse(upstream.body, {
    headers: {
      "Content-Type": upstream.headers.get("content-type") ?? "application/octet-stream",
      "Content-Disposition": "inline",
      // Photos of someone's home: only this browser may keep a copy.
      "Cache-Control": "private, max-age=3600",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
