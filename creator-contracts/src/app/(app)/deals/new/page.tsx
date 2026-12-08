import { getT } from "@/lib/lang";
import DealForm from "@/components/DealForm";
import { DEFAULT_CLAUSES, defaultFields } from "@/lib/template";
import { campaignNames, listDeals } from "@/lib/deals";

export default async function NewDealPage({ searchParams }: { searchParams: Promise<{ campaign?: string }> }) {
  const sp = await searchParams;
  const { t } = await getT();
  const fields = { ...defaultFields(), effectiveDate: new Date().toISOString().slice(0, 10) };
  return (
    <>
      <h1>{t("New agreement")}</h1>
      <DealForm dealId={null} initialFields={fields} initialClauses={DEFAULT_CLAUSES} live={false} initialCampaign={sp.campaign || ""} campaigns={campaignNames(await listDeals())} />
    </>
  );
}
