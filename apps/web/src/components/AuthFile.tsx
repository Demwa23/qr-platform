import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/session";
import { saveBlob } from "../lib/util";

/** Workspace files are served only with the user's token, so fetch them as blobs for display. */
export function useFileObjectUrl(fileId: string | null | undefined) {
  const q = useQuery({ queryKey: ["file", fileId], queryFn: () => api.downloadFile(fileId!), enabled: !!fileId, staleTime: Infinity, gcTime: 5 * 60_000 });
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!q.data) { setUrl(null); return; }
    const u = URL.createObjectURL(q.data);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [q.data]);
  return url;
}

export function AuthImage({ fileId, ...p }: { fileId: string | null | undefined } & Omit<ImgHTMLAttributes<HTMLImageElement>, "src">) {
  const url = useFileObjectUrl(fileId);
  return url ? <img {...p} src={url} /> : <div className={`${p.className ?? ""} animate-pulse bg-slate-100`} />;
}

export async function downloadFile(fileId: string, filename: string) {
  saveBlob(await api.downloadFile(fileId), filename);
}
