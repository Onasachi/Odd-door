import { notFound } from "next/navigation";
import VaultPreview from "./VaultPreview";

/** Development-only arena fixtures, independent of the wallet and live round. */
export default function PreviewPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <VaultPreview />;
}
