import { useQuery } from "@tanstack/react-query";
import type { Branch, Campaign, Client } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Field, Input, Select } from "./ui";

export interface OrgRefsData { campaigns: Campaign[]; branches: Branch[]; clients: Client[]; categories: string[]; campaignsEnabled: boolean }

/** Campaigns, branches, agency clients and categories of the current workspace (for pickers and filters). */
export function useOrgRefs(): OrgRefsData {
  const s = useSession();
  const org = useQuery({ queryKey: ["org", s.org?.id], queryFn: () => api.org(), staleTime: 60_000 });
  const campaigns = useQuery({ queryKey: ["campaigns", s.org?.id], queryFn: () => api.campaigns() });
  const branches = useQuery({ queryKey: ["branches", s.org?.id], queryFn: () => api.branches() });
  const clients = useQuery({ queryKey: ["clients", s.org?.id], queryFn: () => api.clients() });
  const facets = useQuery({ queryKey: ["facets", s.org?.id], queryFn: () => api.facets() });
  return {
    campaigns: campaigns.data?.items ?? [], branches: branches.data?.items ?? [], clients: clients.data?.items ?? [],
    categories: facets.data?.categories.map((c) => c.name) ?? [], campaignsEnabled: !!org.data?.plan.limits.campaigns,
  };
}

type Refs = { campaignId: string; branchId: string; clientId: string; category: string };

/** Pickers to file a code under a campaign, branch, client and category. Hidden when the workspace has none. */
export function OrgRefFields({ refs, value, onChange }: { refs: OrgRefsData; value: Refs; onChange: (v: Refs) => void }) {
  const s = useSession();
  const set = (k: keyof Refs, v: string) => onChange({ ...value, [k]: v });
  return (
    <>
      {refs.campaignsEnabled && refs.campaigns.length > 0 && (
        <Field label="Campaign">
          <Select value={value.campaignId} onChange={(e) => set("campaignId", e.target.value)}>
            <option value="">No campaign</option>
            {refs.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
      )}
      {refs.branches.length > 0 && (
        <Field label="Branch" hint={s.scope?.branchIds ? "You can only create codes for your branches." : undefined}>
          <Select value={value.branchId} onChange={(e) => set("branchId", e.target.value)}>
            {!s.scope?.branchIds && <option value="">Whole organisation</option>}
            {refs.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </Field>
      )}
      {refs.clients.length > 0 && (
        <Field label="Client">
          <Select value={value.clientId} onChange={(e) => set("clientId", e.target.value)}>
            {!s.scope?.clientIds && <option value="">No client</option>}
            {refs.clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
      )}
      <Field label="Category" hint="Optional, for grouping and reports">
        <Input list="qr-categories" value={value.category} maxLength={60} onChange={(e) => set("category", e.target.value)} placeholder="e.g. Menus" />
        <datalist id="qr-categories">{refs.categories.map((c) => <option key={c} value={c} />)}</datalist>
      </Field>
    </>
  );
}

/** The current workspace with its plan, limits, usage, profile and branding. */
export function useOrg() {
  const s = useSession();
  return useQuery({ queryKey: ["org", s.org?.id], queryFn: () => api.org(), staleTime: 60_000, enabled: !!s.org });
}
