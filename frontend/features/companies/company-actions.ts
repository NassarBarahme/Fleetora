/** OD-74: one primary action per company status; every other allowed action sits in the ⋯ menu. */
export type CompanyAction = "approve" | "reject" | "suspend" | "reactivate" | "changePlan";
const ACTIONS: Record<string, { primary: CompanyAction | null; menu: CompanyAction[] }> = {
  PENDING: { primary: "approve", menu: ["reject", "changePlan"] },
  ACTIVE: { primary: "changePlan", menu: ["suspend"] },
  SUSPENDED: { primary: "reactivate", menu: ["changePlan"] },
  REJECTED: { primary: null, menu: ["changePlan"] },
};
export function companyActions(status: string): { primary: CompanyAction | null; menu: CompanyAction[] } {
  const actions = ACTIONS[status];
  return actions ? { primary: actions.primary, menu: [...actions.menu] } : { primary: null, menu: [] };
}
