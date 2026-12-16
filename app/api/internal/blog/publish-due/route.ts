import config from "@/lib/config/config.ts";
import { handleBlogPublishRequest } from "@/lib/blog/cron";
import { captureException } from "@sentry/core";
import { logError } from "@/lib/observability/logger.ts";
import { revalidatePath } from "next/cache";

export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleBlogPublishRequest(request, config.schedulerSecret, async () => {
    try {
      const { publishDueBlogPosts } = await import("@/lib/blog/mutations");
      const result = await publishDueBlogPosts();
      if (result.published > 0) {
        revalidatePath("/", "layout");
      }
      return result;
    } catch (error) {
      captureException(error);
      logError("cron.blog_publish.failed", error);
      throw error;
    }
  });
}
