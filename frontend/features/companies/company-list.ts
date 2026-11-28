import { record } from "@/features/platform/platform-contract";
import { isCompany, type Company } from "./company-contract";

type Request = (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
/** The existing API exposes hasNext rather than total. Never label a partial read as a total. */
export async function readCompanyList(request: Request, filters: { status: string; search: string }, cancelled: () => boolean = () => false) {
  let page = 1, total = 0;
  let items: Company[] = [];
  while (!cancelled()) {
    const result = await request({ action: "companies", ...filters, pageSize: 100, page });
    if (result.status !== "ready") return { status: String(result.status), total: null, items: [] as Company[] };
    const data = result.data;
    if (!record(data) || !Array.isArray(data.items) || !data.items.every(isCompany) || data.page !== page || typeof data.hasNext !== "boolean")
      return { status: "unavailable", total: null, items: [] as Company[] };
    total += data.items.length;
    if (page === 1) items = data.items;
    if (!data.hasNext) return { status: "ready", total, items };
    page += 1;
  }
  return { status: "cancelled", total: null, items: [] as Company[] };
}
