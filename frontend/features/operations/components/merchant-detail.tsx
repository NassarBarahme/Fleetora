"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";
import { Breadcrumb } from "@/components/ui/breadcrumb";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/ui/status-badge";
import { Tab, TabList, TabPanel, Tabs } from "@/components/ui/tabs";
import { useProtectedSession } from "@/features/auth/session/session-context";
import {
  MerchantAccessPanel,
  useMerchantInvitations,
  type MerchantInvitations,
} from "@/features/merchant-access/company-merchant-invitations";
import {
  isMerchantDetailTab,
  merchantPrimaryAction,
  merchantStatusKey,
  visibleMerchantTabs,
  type MerchantDetailTab,
  type MerchantJourney,
  type MerchantPrimaryAction,
} from "@/features/merchants/merchant-journey";
import { useLocale, type TranslationKey } from "@/lib/i18n";
import type { Data, Scope } from "../operations-contract";
import { useOperations } from "../use-operations";
import { MerchantFinance } from "./merchant/merchant-finance";
import { MerchantJourneyCard } from "./merchant/merchant-journey-card";
import { MerchantParcels, MerchantProfile, MerchantTerms } from "./merchant/merchant-sections";
import { ReadState, valueText } from "./operations-ui";
import { OperationsWorkspace, type Permissions } from "./operations-workspace";

const LIST = "/app/merchants";
const tabLabel: Record<MerchantDetailTab, TranslationKey> = {
  overview: "merchantDetail.tab.overview",
  access: "merchantDetail.tab.access",
  terms: "merchantDetail.tab.terms",
  parcels: "merchantDetail.tab.parcels",
  finance: "merchantDetail.tab.finance",
};

export function MerchantDetail({ id }: { id: string }) {
  return (
    <OperationsWorkspace>
      {(scope, permissions) => (
        <MerchantContent
          key={`${scope.userId}:${scope.companyId}:${id}`}
          id={id}
          scope={scope}
          permissions={permissions}
        />
      )}
    </OperationsWorkspace>
  );
}

function MerchantContent({ id, scope, permissions }: { id: string; scope: Scope; permissions: Permissions }) {
  const role = useProtectedSession().user.role;
  const manageInvitations = role === "COMPANY_ADMIN";
  const { result, retry } = useOperations(scope, { resource: "merchants", id });
  // One Refresh for the page: it rereads the merchant and remounts every section's reads.
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => {
    retry();
    setVersion((value) => value + 1);
  }, [retry]);
  const invitations = useMerchantInvitations({
    scope,
    merchantId: id,
    version,
    enabled: manageInvitations,
    onChanged: retry,
  });
  return (
    <ReadState result={result} retry={retry}>
      {(data) =>
        data.kind === "merchant" ? (
          <MerchantPage
            id={id}
            scope={scope}
            data={data}
            role={role}
            permissions={permissions}
            manageInvitations={manageInvitations}
            invitations={invitations}
            version={version}
            refresh={refresh}
          />
        ) : null
      }
    </ReadState>
  );
}

function MerchantPage({
  id,
  scope,
  data,
  role,
  permissions,
  manageInvitations,
  invitations,
  version,
  refresh,
}: {
  id: string;
  scope: Scope;
  data: Extract<Data, { kind: "merchant" }>;
  role: string;
  permissions: Permissions;
  manageInvitations: boolean;
  invitations: MerchantInvitations;
  version: number;
  refresh: () => void;
}) {
  const { t } = useLocale();
  const params = useSearchParams();
  const [focusInvite, setFocusInvite] = useState(false);
  const { merchant, journey } = data;
  const name = valueText(merchant, "name");
  const status = merchantStatusKey({ active: merchant.active, activationStatus: merchant.activationStatus });
  const tabs = visibleMerchantTabs(role, permissions.viewFinance);
  const requested = params.get("tab");
  const active: MerchantDetailTab =
    isMerchantDetailTab(requested) && tabs.includes(requested) ? requested : "overview";
  const choose = (tab: MerchantDetailTab) => {
    const url = new URL(window.location.href);
    if (tab === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", tab);
    window.history.pushState(null, "", `${url.pathname}${url.search}`);
  };
  const primary = merchantPrimaryAction(journey?.nextAction ?? null, {
    manageMerchants: permissions.manageMerchants,
    manageParcels: permissions.manageParcels,
    manageInvitations,
  });
  return (
    <>
      <Breadcrumb
        label={t("merchantPage.breadcrumb")}
        items={[{ label: t("merchantPage.title"), href: LIST }, { label: name }]}
      />
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <h2 className="flex min-w-0 flex-wrap items-center gap-3 text-xl font-semibold leading-7 text-brand-navy">
          <span className="min-w-0 break-words">{name}</span>
          <StatusBadge value={status}>{t(`merchantPage.tab.${status}`)}</StatusBadge>
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" onClick={refresh}>
            {t("merchantDetail.refresh")}
          </Button>
          {primary !== "EDIT" && permissions.manageMerchants && (
            <Button asChild variant="outline">
              <Link href={`${LIST}/${id}/edit`}>{t("merchantPage.edit")}</Link>
            </Button>
          )}
          {primary && (
            <PrimaryAction
              action={primary}
              id={id}
              journey={journey}
              busy={invitations.busy}
              onInvite={() => {
                setFocusInvite(true);
                choose("access");
              }}
              onResend={(invitationId) => {
                invitations.resend(invitationId);
                choose("access");
              }}
            />
          )}
        </div>
      </div>
      {journey && <MerchantJourneyCard journey={journey} paused={status === "PAUSED"} />}
      <Tabs
        value={active}
        onValueChange={(value) => {
          if (isMerchantDetailTab(value)) choose(value);
        }}
      >
        <TabList aria-label={t("merchantDetail.sections")} className="mb-5 flex min-w-0 flex-wrap gap-1 border-b">
          {tabs.map((tab) => (
            <Tab key={tab} value={tab}>
              {t(tabLabel[tab])}
            </Tab>
          ))}
        </TabList>
        <TabPanel value="overview">
          <MerchantProfile merchant={merchant} />
        </TabPanel>
        {tabs.includes("access") && (
          <TabPanel value="access">
            <MerchantAccessPanel
              invitations={invitations}
              merchantActive={merchant.active !== false}
              ownerAccepted={journey?.invitation.state === "ACCEPTED"}
              phone={valueText(merchant, "phone")}
              focusForm={focusInvite}
            />
          </TabPanel>
        )}
        {tabs.includes("terms") && (
          <TabPanel value="terms">
            <MerchantTerms merchant={merchant} />
          </TabPanel>
        )}
        <TabPanel value="parcels">
          <MerchantParcels id={id} statistics={data.statistics} />
        </TabPanel>
        {tabs.includes("finance") && (
          <TabPanel value="finance">
            <MerchantFinance
              key={version}
              id={id}
              scope={scope}
              balances={data.balances}
              active={merchant.activationStatus === "ACTIVE"}
              editable={permissions.approveSettlements}
              onChanged={refresh}
            />
          </TabPanel>
        )}
      </Tabs>
    </>
  );
}

function PrimaryAction({
  action,
  id,
  journey,
  busy,
  onInvite,
  onResend,
}: {
  action: MerchantPrimaryAction;
  id: string;
  journey: MerchantJourney | null;
  busy: boolean;
  onInvite: () => void;
  onResend: (invitationId: string) => void;
}) {
  const { t } = useLocale();
  if (action === "EDIT")
    return (
      <Button asChild variant="primary">
        <Link href={`${LIST}/${id}/edit`}>{t("merchantPage.edit")}</Link>
      </Button>
    );
  if (action === "CREATE_PARCEL")
    return (
      <Button asChild variant="primary">
        <Link href={`/app/parcels/new?merchant=${id}`}>{t("merchantDetail.action.CREATE_PARCEL")}</Link>
      </Button>
    );
  if (action === "VIEW_PARCELS")
    return (
      <Button asChild variant="primary">
        <Link href={`/app/parcels?merchantId=${id}`}>{t("merchantDetail.action.VIEW_PARCELS")}</Link>
      </Button>
    );
  if (action === "INVITE")
    return (
      <Button variant="primary" onClick={onInvite}>
        {t("merchantDetail.action.INVITE")}
      </Button>
    );
  const invitationId = journey?.invitation.invitationId;
  return (
    <Button variant="primary" disabled={busy || !invitationId} onClick={() => invitationId && onResend(invitationId)}>
      {t("merchantDetail.action.RESEND")}
    </Button>
  );
}
