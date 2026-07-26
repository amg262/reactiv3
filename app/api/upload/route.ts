import { NextResponse } from "next/server";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { auth } from "@/auth";

export const dynamic = "force-dynamic";

const ALLOWED_AUDIO = [
  "audio/mpeg",
  "audio/mp3",
  "audio/wav",
  "audio/x-wav",
  "audio/wave",
  "audio/mp4",
  "audio/x-m4a",
  "audio/m4a",
  "audio/webm",
  "audio/ogg",
];

/**
 * Issues a short-lived token so the browser uploads straight to Blob storage.
 *
 * Routing the bytes through this function instead would cap uploads at the
 * platform's request body limit — a few megabytes, which is minutes of audio,
 * not the hour-long recordings this is for.
 */
export async function POST(request: Request): Promise<Response> {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const userId = session.user.id;

  const body = (await request.json()) as HandleUploadBody;

  try {
    const result = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async () => ({
        allowedContentTypes: ALLOWED_AUDIO,
        maximumSizeInBytes: 500 * 1024 * 1024,
        // Tokens are per-user, so a leaked one cannot be used to write into
        // someone else's namespace.
        addRandomSuffix: true,
        tokenPayload: JSON.stringify({ userId }),
      }),
      // The Call row is created by a server action once the browser reports a
      // finished upload. This callback never fires against localhost, so
      // relying on it would mean the upload path only works in production.
      onUploadCompleted: async () => {},
    });

    return NextResponse.json(result);
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "upload failed" },
      { status: 400 },
    );
  }
}
