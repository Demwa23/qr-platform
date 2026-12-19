import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { normalizeStyle, type QrStyleInput } from "@qr/shared";
import { api, useSession } from "../lib/session";
import { Button, Card, Empty, Loading, PageHeader, QrPreview, useToast } from "../components/ui";
import { Studio } from "../components/Studio";
import { errorMessage, fmtDate } from "../lib/util";

/** The customization studio as a standalone workspace for building reusable brand templates. */
export default function Templates() {
  const s = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const list = useQuery({ queryKey: ["templates", s.org?.id], queryFn: () => api.templates() });
  const [style, setStyle] = useState<QrStyleInput>(normalizeStyle({}));
  const del = useMutation({
    mutationFn: (id: string) => api.deleteTemplate(id),
    onSuccess: () => { toast("Template deleted"); qc.invalidateQueries({ queryKey: ["templates"] }); },
    onError: (e) => toast(errorMessage(e), "error"),
  });
  return (
    <>
      <PageHeader title="Customization studio" subtitle="Design a look once, save it as a template, and apply it to new codes and bulk jobs." />
      <Studio content="https://example.com/your-brand" value={style} onChange={setStyle} name="template-preview" />
      <Card title="Saved templates" className="mt-8">
        {list.isLoading ? <Loading /> : !list.data?.items.length ? <Empty title="No templates yet">Use “Save current style as…” in the studio above.</Empty> : (
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-5">
            {list.data.items.map((t) => (
              <div key={t.id} className="rounded-lg border border-slate-200 p-3 text-center">
                <QrPreview content="https://example.com" style={t.style} size={120} className="mx-auto" />
                <div className="mt-2 truncate text-sm font-medium">{t.name}</div>
                <div className="text-xs text-slate-500">{fmtDate(t.createdAt)}</div>
                <div className="mt-2 flex justify-center gap-1">
                  <Button variant="ghost" onClick={() => setStyle(normalizeStyle(t.style))}>Edit</Button>
                  {s.can("qr:write") && <Button variant="ghost" onClick={() => del.mutate(t.id)}>Delete</Button>}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}
