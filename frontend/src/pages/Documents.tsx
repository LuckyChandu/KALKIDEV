import DocCenter from "@/components/DocCenter";
import { PageHeader } from "@/components/erp";

export default function Documents() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Documents & AI Match Verification"
        subtitle="Upload tender BOQs, schedules, drawings or scans — extract items with AI, then verify each reference match with a confidence score. Nothing is auto-approved."
      />
      <DocCenter />
    </div>
  );
}
