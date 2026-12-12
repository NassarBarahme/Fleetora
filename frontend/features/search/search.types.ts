import type { CompanyFailure } from "@/lib/api/company-request.server";

export type Scope = { userId: string; companyId: string };
export type ParcelHit = { id: string; trackingNumber: string; recipientName: string; recipientPhone: string; status: string };
export type NamedHit = { id: string; name: string; phone: string };
/** A group is null when the signed-in role has no page for it. */
export type SearchGroups = { parcels: ParcelHit[] | null; merchants: NamedHit[] | null; drivers: NamedHit[] | null };
export type SearchResult = { status: CompanyFailure } | { status: "ready"; groups: SearchGroups };
/** Counts of requests waiting for company review; a queue the role cannot open is null. */
export type RequestCounts = { parcelChanges: number | null; settlements: number | null; total: number };
export type CountsResult = { status: CompanyFailure } | { status: "ready"; counts: RequestCounts };
