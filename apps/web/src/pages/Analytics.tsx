import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api, useSession } from "../lib/session";
import { Button, Card, ErrorBox, Loading, PageHeader, Select, Stat, useToast } from "../components/ui";
import { AnalyticsPanels, BarList, ScanTrend } from "../components/Charts";
import { browserTz, errorMessage, fmtNum, saveBlob } from "../lib/util";

export default function Analytics() {
  const s = useSession();
  const toast = useToast();
  const [days, setDays] = useState(30);
  const q = useQuery({ queryKey: ["overview", s.org?.id, days], queryFn: () => api.overview({ days, tz: browserTz() }) });
  return (
    <>
      <PageHeader title="Analytics" subtitle="Scans across every dynamic code in this workspace"
        actions={<>
          <Select value={days} onChange={(e) => setDays(Number(e.target.value))} className="w-auto" aria-label="Period">{[7, 30, 90, 365].map((d) => <option key={d} value={d}>Last {d} days</option>)}</Select>
          <Button variant="secondary" onClick={async () => { try { saveBlob(await api.scansCsv(undefined, { days }), "scans.csv"); } catch (e) { toast(errorMessage(e), "error"); } }}>Export CSV</Button>
        </>} />
      {q.isLoading ? <Loading /> : q.error ? <ErrorBox error={q.error} onRetry={() => q.refetch()} /> : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Scans" value={fmtNum(q.data!.total)} />
            <Stat label="Unique visitors" value={fmtNum(q.data!.unique)} />
            <Stat label="Avg per day" value={fmtNum(Math.round(q.data!.total / Math.max(q.data!.series.length, 1)))} />
            <Stat label="Active codes" value={fmtNum(q.data!.codes.active)} />
          </div>
          <Card title="Scans over time"><ScanTrend data={q.data!.series} height={300} /></Card>
          {!!q.data!.topCodes?.length && (
            <Card title="Most scanned codes">
              <BarList rows={q.data!.topCodes.map((t) => ({ name: t.name, value: t.scans }))} />
              <div className="mt-2 flex flex-wrap gap-3 text-xs">{q.data!.topCodes.map((t) => <Link key={t.id} to={`/codes/${t.id}`} className="text-blue-600">{t.name} →</Link>)}</div>
            </Card>
          )}
          <AnalyticsPanels s={q.data!} />
        </div>
      )}
    </>
  );
}
