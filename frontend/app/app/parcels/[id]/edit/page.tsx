import { ParcelFormPage } from "@/features/operations/components/parcel-form-page";

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ParcelFormPage id={(await params).id} />;
}
