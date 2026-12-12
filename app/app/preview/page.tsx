import { notFound } from "next/navigation";
import ScenePreview from "@/components/ScenePreview";

/** Development-only page to check every scene state without a live round. Not served in production. */
export default function PreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <ScenePreview />;
}
