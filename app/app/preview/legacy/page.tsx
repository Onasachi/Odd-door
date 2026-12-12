import { notFound } from "next/navigation";
import ScenePreview from "@/components/ScenePreview";
import "./legacy.css";

export default function LegacyPreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <ScenePreview />;
}
