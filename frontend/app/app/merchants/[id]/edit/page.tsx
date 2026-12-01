import { MerchantFormPage } from "@/features/operations/components/merchant-form-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <MerchantFormPage id={(await params).id} />;
}
