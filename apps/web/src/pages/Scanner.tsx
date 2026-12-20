import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import jsQR from "jsqr";
import { api } from "../lib/session";
import { Button, Card, PageHeader } from "../components/ui";
import { decode1D } from "../lib/barcodeScan";
import { ScanResultPanel } from "./Barcodes";

interface Result { text: string; at: number; format?: string }

function decodeImageData(d: ImageData): string | null {
  return jsQR(d.data, d.width, d.height, { inversionAttempts: "attemptBoth" })?.data ?? null;
}

/** Scan with the device camera or from an image file. Recognises this platform's short links and opens the matching code. */
export default function Scanner() {
  const video = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [match, setMatch] = useState<{ id: string; name: string } | null>(null);
  const stream = useRef<MediaStream | null>(null);

  const stop = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    setRunning(false);
  };
  useEffect(() => stop, []);

  const found = async (text: string, format?: string) => {
    setResult({ text, at: Date.now(), format });
    setMatch(null);
    const m = text.match(/\/r\/([0-9A-Za-z]{5,12})$/);
    if (m) {
      try {
        const r = await api.listQr({ search: m[1], pageSize: 1 });
        const hit = r.items.find((q) => q.shortCode === m[1]);
        if (hit) setMatch({ id: hit.id, name: hit.name });
      } catch { /* not ours or no access */ }
    }
  };

  const start = async () => {
    setError(null);
    setResult(null);
    try {
      const s = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
      stream.current = s;
      video.current!.srcObject = s;
      await video.current!.play();
      setRunning(true);
      let frame = 0;
      let busy1D = false;
      const tick = () => {
        if (!stream.current || !video.current || !canvas.current) return;
        const v = video.current;
        if (v.readyState === v.HAVE_ENOUGH_DATA) {
          const c = canvas.current;
          c.width = v.videoWidth;
          c.height = v.videoHeight;
          const ctx = c.getContext("2d", { willReadFrequently: true })!;
          ctx.drawImage(v, 0, 0, c.width, c.height);
          const data = ctx.getImageData(0, 0, c.width, c.height);
          const text = decodeImageData(data);
          if (text) { stop(); found(text); return; }
          // Striped barcodes: try every few frames (slower than QR), one attempt at a time.
          if (++frame % 4 === 0 && !busy1D) {
            busy1D = true;
            decode1D(c, data).then((r) => { if (r && stream.current) { stop(); found(r.text, r.format); } }).finally(() => { busy1D = false; });
          }
        }
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    } catch (e) {
      setError((e as Error).name === "NotAllowedError" ? "Camera permission was denied. Allow camera access or scan an image file instead." : "No camera is available. Scan an image file instead.");
    }
  };

  const fromFile = async (f: File) => {
    setError(null);
    const img = new Image();
    const url = URL.createObjectURL(f);
    await new Promise((r, j) => { img.onload = r; img.onerror = j; img.src = url; }).catch(() => setError("Couldn't read that image"));
    const c = canvas.current!;
    const scale = Math.min(1, 1600 / Math.max(img.width, img.height));
    c.width = Math.round(img.width * scale);
    c.height = Math.round(img.height * scale);
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url);
    const data = ctx.getImageData(0, 0, c.width, c.height);
    const text = decodeImageData(data);
    if (text) return found(text);
    const bar = await decode1D(c, data);
    if (bar) found(bar.text, bar.format); else setError("No QR code or barcode found in that image.");
  };

  const isUrl = result && /^https?:\/\//i.test(result.text);
  return (
    <>
      <PageHeader title="Scanner" subtitle="Test your printed QR codes and barcodes, and scan stock barcodes to receive, issue or count items." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Camera">
          <div className="relative aspect-square overflow-hidden rounded-xl bg-slate-900">
            <video ref={video} className="h-full w-full object-cover" muted playsInline />
            {!running && <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-300">Camera is off</div>}
            {running && <div className="pointer-events-none absolute inset-[15%] rounded-2xl border-4 border-white/80" />}
          </div>
          <canvas ref={canvas} className="hidden" />
          <div className="mt-3 flex flex-wrap gap-2">
            {running ? <Button variant="secondary" onClick={stop}>Stop camera</Button> : <Button onClick={start}>Start camera</Button>}
            <label className="inline-flex cursor-pointer items-center rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium hover:bg-slate-50">
              Scan an image…<input type="file" accept="image/*" className="sr-only" onChange={(e) => e.target.files?.[0] && fromFile(e.target.files[0])} />
            </label>
          </div>
          {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
        </Card>
        <Card title="Result">
          {!result ? <p className="text-sm text-slate-500">Point the camera at a QR code or barcode. Hold barcodes level, filling most of the frame.</p> : (
            <div className="space-y-3 text-sm">
              <pre className="whitespace-pre-wrap break-all rounded-lg bg-slate-50 p-3 font-mono text-xs">{result.text}</pre>
              {result.format && <p className="text-xs text-slate-500">Barcode type: {result.format.replace(/_/g, "-").toUpperCase()}</p>}
              {match && <p className="rounded-lg bg-green-50 p-3 text-green-900">This is your code <Link className="font-semibold underline" to={`/codes/${match.id}`}>{match.name}</Link>.</p>}
              {!match && <ScanResultPanel key={result.at} code={result.text} />}
              <div className="flex gap-2">
                {isUrl && <a href={result.text} target="_blank" rel="noopener noreferrer nofollow"><Button variant="secondary">Open link</Button></a>}
                <Button variant="secondary" onClick={() => navigator.clipboard.writeText(result.text)}>Copy</Button>
                <Button variant="ghost" onClick={() => { setResult(null); start(); }}>Scan again</Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </>
  );
}
