import { getOptionalSession } from "@/lib/auth/session.ts";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const session = await getOptionalSession(request.headers);
  const user = session ? { name: session.user.name, isAdmin: Boolean(session.user.isAdmin) } : null;
  return Response.json(
    { user },
    {
      headers: {
        "Cache-Control": "private, no-store",
      },
    },
  );
}
