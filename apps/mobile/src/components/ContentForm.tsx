import { useState } from "react";
import { Alert, Pressable, Switch, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import * as DocumentPicker from "expo-document-picker";
import { CARD_TEMPLATES, SOCIAL_NETWORKS, type QrType, type Upload } from "@qr/shared";
import { api, errorMessage } from "../lib/session";
import { uploadNative } from "../lib/util";
import { Button, Chip, Field, Input, s } from "./ui";
import { PollFields } from "./Poll";
import { PayFields } from "./Payments";
import { MenuFields } from "./solutions/menu";
import { QueueFields } from "./solutions/queue";
import { InventoryFields } from "./solutions/inventory";
import { TicketFields } from "./solutions/tickets";
import { AttendanceFields } from "./solutions/attendance";
import { VerifyFields } from "./solutions/verify";
import { LoyaltyFields } from "./solutions/loyalty";
import { ReviewFields } from "./solutions/reviews";
import { BusinessFields } from "./Business";

type V = Record<string, any>;

/** Editable fields for each QR content type; same field names and validation as the web app and API. */
export function ContentForm({ type, value, onChange, errors, showErrors }: {
  type: QrType; value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean;
}) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const text = (k: string, label: string, extra: Partial<React.ComponentProps<typeof Input>> = {}) => (
    <Field key={k} label={label} error={err(k)}>
      <Input value={String(value[k] ?? "")} onChangeText={(t) => set(k, t)} autoCapitalize="none" accessibilityLabel={label} {...extra} />
    </Field>
  );
  const num = (k: string, label: string) => (
    <Field key={k} label={label} error={err(k)}>
      <Input
        value={String(value[k] ?? "")}
        keyboardType="numbers-and-punctuation"
        accessibilityLabel={label}
        onChangeText={(t) => set(k, t === "" || t === "-" || t.endsWith(".") ? t : Number.isNaN(Number(t)) ? value[k] : Number(t))}
      />
    </Field>
  );

  switch (type) {
    case "url":
      return text("url", "Website URL", { keyboardType: "url", placeholder: "https://example.com" });
    case "text":
      return text("text", "Text", { multiline: true, maxLength: 2000, autoCapitalize: "sentences" });
    case "email":
      return <View>{text("to", "Email address", { keyboardType: "email-address" })}{text("subject", "Subject", { autoCapitalize: "sentences" })}{text("body", "Message", { multiline: true, autoCapitalize: "sentences" })}</View>;
    case "phone":
      return text("number", "Phone number", { keyboardType: "phone-pad", placeholder: "+254 700 000000" });
    case "sms":
      return <View>{text("number", "Phone number", { keyboardType: "phone-pad" })}{text("message", "Message", { multiline: true, maxLength: 500, autoCapitalize: "sentences" })}</View>;
    case "wifi":
      return (
        <View>
          {text("ssid", "Network name (SSID)")}
          <Field label="Security">
            <View style={s.wrap}>
              {[["WPA", "WPA/WPA2/WPA3"], ["WEP", "WEP"], ["nopass", "Open"]].map(([k, l]) => (
                <Chip key={k} label={l} active={(value.encryption ?? "WPA") === k} onPress={() => set("encryption", k)} />
              ))}
            </View>
          </Field>
          {value.encryption !== "nopass" && text("password", "Password")}
          <Pressable style={[s.row, { justifyContent: "space-between", marginBottom: 12 }]} onPress={() => set("hidden", !value.hidden)}>
            <Text style={s.p}>Hidden network</Text>
            <Switch value={!!value.hidden} onValueChange={(b) => set("hidden", b)} accessibilityLabel="Hidden network" />
          </Pressable>
        </View>
      );
    case "vcard":
      return (
        <View>
          {text("firstName", "First name", { autoCapitalize: "words" })}{text("lastName", "Last name", { autoCapitalize: "words" })}
          {text("organization", "Company", { autoCapitalize: "words" })}{text("title", "Job title", { autoCapitalize: "words" })}
          {text("phone", "Work phone", { keyboardType: "phone-pad" })}{text("mobile", "Mobile", { keyboardType: "phone-pad" })}
          {text("email", "Email", { keyboardType: "email-address" })}{text("website", "Website", { keyboardType: "url" })}
          {text("whatsapp", "WhatsApp number (optional)", { keyboardType: "phone-pad" })}
          {text("address", "Address", { autoCapitalize: "words" })}{text("note", "About (optional)", { multiline: true, autoCapitalize: "sentences" })}
          <Field label="Business card design">
            <View style={s.wrap}>
              {CARD_TEMPLATES.map((t) => <Chip key={t.id} label={t.label} active={(value.template ?? "classic") === t.id} onPress={() => set("template", t.id)} />)}
            </View>
          </Field>
          {showErrors && errors._ ? <Text style={s.error}>{errors._}</Text> : null}
        </View>
      );
    case "geo":
      return <View>{num("latitude", "Latitude")}{num("longitude", "Longitude")}{text("label", "Place name (optional)", { autoCapitalize: "words" })}</View>;
    case "event":
      return (
        <View>
          {text("title", "Event title", { autoCapitalize: "sentences" })}
          {text("start", "Starts (YYYY-MM-DDTHH:MM, local time)", { placeholder: "2027-03-01T09:00" })}
          {text("end", "Ends (YYYY-MM-DDTHH:MM)", { placeholder: "2027-03-01T17:00" })}
          {text("location", "Location", { autoCapitalize: "words" })}
          {text("description", "Description", { multiline: true, autoCapitalize: "sentences" })}
        </View>
      );
    case "poll":
      return <PollFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "social":
      return <SocialFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "product":
      return <ProductPicker value={value} onChange={onChange} error={err("productId")} />;
    case "pay":
      return <PayFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "menu":
      return <MenuFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "queue":
      return <QueueFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "inventory":
      return <InventoryFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "ticket":
      return <TicketFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "attendance":
      return <AttendanceFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "verify":
      return <VerifyFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "loyalty":
      return <LoyaltyFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "review":
      return <ReviewFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "business":
      return <BusinessFields value={value} onChange={onChange} errors={errors} showErrors={showErrors} />;
    case "document":
      return <DocumentField value={value} onChange={onChange} error={err("fileId")} />;
  }
}

const NETWORK_LABEL: Record<string, string> = { facebook: "Facebook", instagram: "Instagram", x: "X", tiktok: "TikTok", linkedin: "LinkedIn", youtube: "YouTube", whatsapp: "WhatsApp", telegram: "Telegram", website: "Website", other: "Other" };

function SocialFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const links: { network: string; label?: string; url: string }[] = value.links ?? [];
  const setLink = (i: number, p: Partial<(typeof links)[number]>) => onChange({ ...value, links: links.map((l, j) => (j === i ? { ...l, ...p } : l)) });
  return (
    <View>
      <Field label="Page title" error={showErrors ? errors.title : undefined}><Input value={value.title ?? ""} onChangeText={(t) => onChange({ ...value, title: t })} accessibilityLabel="Page title" /></Field>
      <Field label="Description (optional)"><Input value={value.description ?? ""} multiline maxLength={300} onChangeText={(t) => onChange({ ...value, description: t })} accessibilityLabel="Description" /></Field>
      {links.map((l, i) => (
        <View key={i} style={{ borderWidth: 1, borderColor: "#e2e8f0", borderRadius: 10, padding: 10, marginBottom: 10 }}>
          <View style={s.wrap}>{SOCIAL_NETWORKS.map((n) => <Chip key={n} label={NETWORK_LABEL[n]} active={l.network === n} onPress={() => setLink(i, { network: n })} />)}</View>
          <Field label="Link" error={showErrors ? errors[`links.${i}.url`] : undefined}><Input value={l.url} autoCapitalize="none" keyboardType="url" placeholder="https://" onChangeText={(t) => setLink(i, { url: t })} accessibilityLabel={`Link ${i + 1}`} /></Field>
          <Button title="Remove" variant="secondary" onPress={() => onChange({ ...value, links: links.filter((_, j) => j !== i) })} />
        </View>
      ))}
      {links.length < 12 && <Button title="+ Add link" variant="secondary" onPress={() => onChange({ ...value, links: [...links, { network: "instagram", label: "", url: "" }] })} />}
      {showErrors && errors.links ? <Text style={s.error}>{errors.links}</Text> : null}
    </View>
  );
}

function ProductPicker({ value, onChange, error }: { value: V; onChange: (v: V) => void; error?: string }) {
  const q = useQuery({ queryKey: ["products", "picker"], queryFn: () => api.products({ pageSize: 100, status: "published" }) });
  if (q.isPending) return <Text style={s.hint}>Loading products…</Text>;
  if (q.isError) return <Text style={s.error}>{errorMessage(q.error)}</Text>;
  if (!q.data.items.length) return <Text style={s.hint}>You have no published products yet. Add products on the web dashboard (Products), then create their code here.</Text>;
  return (
    <Field label="Product" error={error}>
      <View style={s.wrap}>{q.data.items.map((p) => <Chip key={p.id} label={p.name} active={value.productId === p.id} onPress={() => onChange({ ...value, productId: p.id })} />)}</View>
    </Field>
  );
}

function DocumentField({ value, onChange, error }: { value: V; onChange: (v: V) => void; error?: string }) {
  const [busy, setBusy] = useState(false);
  const pick = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: "application/pdf", copyToCacheDirectory: true });
    if (r.canceled || !r.assets?.[0]) return;
    const a = r.assets[0];
    setBusy(true);
    try {
      const up = await uploadNative<Upload>("/uploads", { uri: a.uri, name: a.name, mimeType: a.mimeType ?? "application/pdf" }, { purpose: "document" });
      onChange({ ...value, fileId: up.id, title: value.title || a.name.replace(/\.pdf$/i, "") });
    } catch (e) { Alert.alert("Upload failed", errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <View>
      <Field label="Title"><Input value={value.title ?? ""} onChangeText={(t) => onChange({ ...value, title: t })} accessibilityLabel="Document title" /></Field>
      <Field label="Description (optional)"><Input value={value.description ?? ""} multiline onChangeText={(t) => onChange({ ...value, description: t })} accessibilityLabel="Document description" /></Field>
      <Field label="PDF file" error={error}><Button title={value.fileId ? "✓ Uploaded · replace" : "Choose a PDF (max 15 MB)"} variant="secondary" loading={busy} onPress={pick} /></Field>
    </View>
  );
}

export { fromApiPayload, toApiPayload } from "../lib/payload";
