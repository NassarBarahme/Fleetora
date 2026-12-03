import { isCompanyPage, type Company } from "./company-contract";

type Request = (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
/** OD-75: the server reports the total; one request, no client-side counting. */
export async function readCompanyList(request: Request, filters: { status: string; search: string }, cancelled: () => boolean = () => false) {
  const result = await request({ action: "companies", ...filters, pageSize: 25, page: 1 });
  if (cancelled()) return { status: "cancelled", total: null, items: [] as Company[] };
  if (result.status !== "ready") return { status: String(result.status), total: null, items: [] as Company[] };
  if (!isCompanyPage(result.data)) return { status: "unavailable", total: null, items: [] as Company[] };
  return { status: "ready", total: result.data.total, items: result.data.items };
}
