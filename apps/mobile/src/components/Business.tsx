import { useState, type ReactNode } from "react";
import { Alert, Image, Pressable, Switch, Text, View } from "react-native";
import * as ImagePicker from "expo-image-picker";
import { BUSINESS_COLOR_PAIRS, BUSINESS_DAY_LABELS, BUSINESS_DAYS, BUSINESS_FACILITIES, BUSINESS_SOCIALS, defaultDays, type BusinessDayHours, type Upload } from "@qr/shared";
import { errorMessage } from "../lib/session";
import { normalizeTimeInput } from "../lib/payload";
import { uploadNative } from "../lib/util";
import { Button, Chip, colors, Field, Input, s } from "./ui";

type V = Record<string, any>;
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

function Section({ title, hint, children }: { title: string; hint: string; children: ReactNode }) {
  return (
    <View style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, marginBottom: 12, backgroundColor: "#fff" }}>
      <Text style={s.h2}>{title}</Text>
      <Text style={[s.hint, { marginTop: -6, marginBottom: 10 }]}>{hint}</Text>
      {children}
    </View>
  );
}

function ImagePickerField({ label, hint, fileId, onChange, aspect }: { label: string; hint: string; fileId: string; onChange: (id: string) => void; aspect: [number, number] }) {
  const [busy, setBusy] = useState(false);
  const [localUri, setLocalUri] = useState<string | null>(null);
  const pick = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], allowsEditing: true, aspect, quality: 0.8 });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    if (a.fileSize && a.fileSize > MAX_IMAGE_BYTES) return Alert.alert("Image too large", "Pick an image under 5 MB.");
    const mime = a.mimeType && /^image\/(png|jpeg|webp)$/.test(a.mimeType) ? a.mimeType : "image/jpeg";
    setBusy(true);
    try {
      const up = await uploadNative<Upload>("/uploads", { uri: a.uri, name: a.fileName ?? `image.${mime.split("/")[1]}`, mimeType: mime }, { purpose: "image" });
      setLocalUri(a.uri);
      onChange(up.id);
    } catch (e) { Alert.alert("Upload failed", errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Field label={label} hint={`${hint} JPG, PNG or WebP, up to 5 MB.`}>
      <View style={[s.row, { gap: 10 }]}>
        {fileId && localUri ? <Image source={{ uri: localUri }} style={{ width: aspect[0] > aspect[1] ? 96 : 56, height: 56, borderRadius: 8 }} accessibilityLabel={label} /> : null}
        <Button title={fileId ? "✓ Uploaded · replace" : "Choose image"} variant="secondary" loading={busy} onPress={pick} style={{ flex: 1 }} />
        {fileId ? <Button title="Remove" variant="secondary" onPress={() => { setLocalUri(null); onChange(""); }} /> : null}
      </View>
    </Field>
  );
}

function DayRow({ label, day, onChange, error }: { label: string; day: BusinessDayHours; onChange: (d: BusinessDayHours) => void; error?: string }) {
  const setSlot = (i: number, patch: Partial<{ from: string; to: string }>) => onChange({ ...day, slots: day.slots.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: "#f1f5f9", paddingVertical: 8 }}>
      <View style={[s.row, { justifyContent: "space-between" }]}>
        <Text style={s.label}>{label}</Text>
        <View style={s.row}>
          <Text style={[s.hint, { marginRight: 6 }]}>{day.open ? "Open" : "Closed"}</Text>
          <Switch value={day.open} accessibilityLabel={`Open on ${label}`} onValueChange={(b) => onChange({ open: b, slots: b && !day.slots.length ? [{ from: "09:00", to: "17:00" }] : day.slots })} />
        </View>
      </View>
      {day.open && day.slots.map((x, i) => (
        <View key={i} style={[s.row, { gap: 8, marginTop: 6 }]}>
          <Input style={{ flex: 1 }} value={x.from} placeholder="09:00" keyboardType="numbers-and-punctuation" accessibilityLabel={`${label} opens`} onChangeText={(t) => setSlot(i, { from: t })} onBlur={() => setSlot(i, { from: normalizeTimeInput(x.from) })} />
          <Text style={s.hint}>to</Text>
          <Input style={{ flex: 1 }} value={x.to} placeholder="17:00" keyboardType="numbers-and-punctuation" accessibilityLabel={`${label} closes`} onChangeText={(t) => setSlot(i, { to: t })} onBlur={() => setSlot(i, { to: normalizeTimeInput(x.to) })} />
          {day.slots.length > 1 ? <Pressable accessibilityRole="button" accessibilityLabel="Remove period" onPress={() => onChange({ ...day, slots: day.slots.filter((_, j) => j !== i) })}><Text style={{ color: colors.danger, fontSize: 18, paddingHorizontal: 6 }}>✕</Text></Pressable> : null}
        </View>
      ))}
      {day.open && day.slots.length < 3 ? <Pressable onPress={() => onChange({ ...day, slots: [...day.slots, { from: "14:00", to: "18:00" }] })}><Text style={{ color: colors.primary, fontSize: 12, marginTop: 6 }}>+ Add a break / second period</Text></Pressable> : null}
      {error ? <Text style={s.error}>{error}</Text> : null}
    </View>
  );
}

/** Business Page editor on the phone: same fields and validation as the web editor and the API. */
export function BusinessFields({ value, onChange, errors, showErrors }: { value: V; onChange: (v: V) => void; errors: Record<string, string>; showErrors: boolean }) {
  const set = (k: string, v: unknown) => onChange({ ...value, [k]: v });
  const setIn = (group: string, k: string, v: unknown) => onChange({ ...value, [group]: { ...(value[group] ?? {}), [k]: v } });
  const err = (k: string) => (showErrors ? errors[k] : undefined);
  const text = (k: string, label: string, extra: Partial<React.ComponentProps<typeof Input>> = {}) => (
    <Field key={k} label={label} error={err(k)}><Input value={String(value[k] ?? "")} onChangeText={(t) => set(k, t)} accessibilityLabel={label} {...extra} /></Field>
  );
  const groupText = (group: string, k: string, label: string, extra: Partial<React.ComponentProps<typeof Input>> = {}) => (
    <Field key={`${group}.${k}`} label={label} error={err(`${group}.${k}`)}><Input value={String(value[group]?.[k] ?? "")} onChangeText={(t) => setIn(group, k, t)} accessibilityLabel={label} autoCapitalize="none" {...extra} /></Field>
  );
  const hours = { mode: "none", format: "12", timezone: "Africa/Nairobi", ...(value.hours ?? {}) };
  const days: BusinessDayHours[] = hours.days?.length === 7 ? hours.days : defaultDays();
  const setHours = (patch: V) => set("hours", { ...hours, days, ...patch });
  const [range, setRange] = useState({ from: "09:00", to: "19:00" });
  const facilities: string[] = value.facilities ?? [];
  const socials: { network: string; url: string }[] = value.socials ?? [];
  const loc = value.location ?? {};

  return (
    <View>
      <Section title="Design" hint="Choose your colour scheme and images">
        <View style={s.wrap}>
          {BUSINESS_COLOR_PAIRS.map(([a, b]) => (
            <Pressable key={a} accessibilityRole="button" accessibilityLabel={`Colours ${a} and ${b}`} onPress={() => onChange({ ...value, primaryColor: a, secondaryColor: b })}
              style={{ flexDirection: "row", width: 48, height: 32, borderRadius: 8, overflow: "hidden", marginRight: 6, marginBottom: 6, borderWidth: 2, borderColor: value.primaryColor === a && value.secondaryColor === b ? colors.primary : "transparent" }}>
              <View style={{ flex: 1, backgroundColor: a }} /><View style={{ flex: 1, backgroundColor: b }} />
            </Pressable>
          ))}
        </View>
        {text("primaryColor", "Primary colour", { placeholder: "#1d4ed8", autoCapitalize: "none", maxLength: 7 })}
        {text("secondaryColor", "Secondary colour", { placeholder: "#e0e7ff", autoCapitalize: "none", maxLength: 7 })}
        <ImagePickerField label="Cover image" hint="Across the top of the page." aspect={[2, 1]} fileId={value.coverFileId ?? ""} onChange={(id) => set("coverFileId", id)} />
        <ImagePickerField label="Logo" hint="Shown over the cover." aspect={[1, 1]} fileId={value.logoFileId ?? ""} onChange={(id) => set("logoFileId", id)} />
      </Section>

      <Section title="Business information" hint="Name, tagline and a main button">
        {text("company", "Company name *", { autoCapitalize: "words", maxLength: 120 })}
        {text("title", "Title", { autoCapitalize: "sentences", maxLength: 120 })}
        {text("subtitle", "Subtitle", { autoCapitalize: "sentences", maxLength: 300 })}
        {groupText("button", "label", "Button text (optional)", { autoCapitalize: "sentences", maxLength: 40, placeholder: "Book now" })}
        {groupText("button", "url", "Button link", { keyboardType: "url", placeholder: "https://…" })}
      </Section>

      <Section title="Opening hours" hint="If applicable, provide your business hours">
        <View style={s.wrap}>
          {[["days", "Set hours"], ["always", "Open 24/7"], ["none", "Don't show"]].map(([m, l]) => <Chip key={m} label={l!} active={hours.mode === m} onPress={() => setHours({ mode: m })} />)}
        </View>
        {hours.mode === "days" && (
          <>
            <View style={s.wrap}>{[["12", "AM/PM"], ["24", "24 hrs"]].map(([f, l]) => <Chip key={f} label={l!} active={hours.format === f} onPress={() => setHours({ format: f })} />)}</View>
            <Text style={[s.label, { marginTop: 6 }]}>Monday – Friday</Text>
            <View style={[s.row, { gap: 8, marginBottom: 8 }]}>
              <Input style={{ flex: 1 }} value={range.from} keyboardType="numbers-and-punctuation" accessibilityLabel="Weekdays open" onChangeText={(t) => setRange({ ...range, from: t })} onBlur={() => setRange((r) => ({ ...r, from: normalizeTimeInput(r.from) }))} />
              <Text style={s.hint}>to</Text>
              <Input style={{ flex: 1 }} value={range.to} keyboardType="numbers-and-punctuation" accessibilityLabel="Weekdays close" onChangeText={(t) => setRange({ ...range, to: t })} onBlur={() => setRange((r) => ({ ...r, to: normalizeTimeInput(r.to) }))} />
            </View>
            <Button title="Apply to Mon – Fri" variant="secondary" onPress={() => setHours({ days: days.map((d, i) => (i < 5 ? { open: true, slots: [{ from: normalizeTimeInput(range.from), to: normalizeTimeInput(range.to) }] } : d)) })} />
            <Text style={[s.hint, { marginTop: 8 }]}>Or set each day:</Text>
            {BUSINESS_DAYS.map((d, i) => (
              <DayRow key={d} label={BUSINESS_DAY_LABELS[d]} day={days[i]!} error={err(`hours.days.${i}.slots`) ?? err(`hours.days.${i}.slots.0.from`) ?? err(`hours.days.${i}.slots.0.to`)} onChange={(nd) => setHours({ days: days.map((x, j) => (j === i ? nd : x)) })} />
            ))}
          </>
        )}
      </Section>

      <Section title="Contact information" hint="Call, WhatsApp, email and website buttons">
        {groupText("contact", "name", "Full name", { autoCapitalize: "words" })}
        {groupText("contact", "phone", "Phone number", { keyboardType: "phone-pad" })}
        {groupText("contact", "whatsapp", "WhatsApp (optional)", { keyboardType: "phone-pad" })}
        {groupText("contact", "email", "Email", { keyboardType: "email-address" })}
        {groupText("contact", "website", "Website", { keyboardType: "url", placeholder: "example.co.ke" })}
      </Section>

      <Section title="Location" hint="Your address, or a Google Maps link">
        <View style={s.wrap}>{[["manual", "Manual"], ["url", "Map link"]].map(([m, l]) => <Chip key={m} label={l!} active={(loc.mode ?? "manual") === m} onPress={() => setIn("location", "mode", m)} />)}</View>
        {(loc.mode ?? "manual") === "manual" ? (
          <>
            {groupText("location", "street", "Street and building", { autoCapitalize: "words" })}
            {groupText("location", "postalCode", "Postal code")}
            {groupText("location", "city", "City / town", { autoCapitalize: "words" })}
            {groupText("location", "state", "County / state", { autoCapitalize: "words" })}
            {groupText("location", "country", "Country", { autoCapitalize: "words" })}
          </>
        ) : groupText("location", "url", "Google Maps link", { keyboardType: "url", placeholder: "https://maps.app.goo.gl/…" })}
      </Section>

      <Section title="Facilities" hint="Tap the facilities you offer">
        <View style={s.wrap}>
          {BUSINESS_FACILITIES.map((f) => {
            const on = facilities.includes(f.id);
            return <Chip key={f.id} label={`${on ? "✓ " : ""}${f.label}`} active={on} onPress={() => set("facilities", on ? facilities.filter((x) => x !== f.id) : [...facilities, f.id])} />;
          })}
        </View>
      </Section>

      <Section title="About the company" hint="A summary about your company">
        {text("about", "Summary", { multiline: true, maxLength: 2000, autoCapitalize: "sentences" })}
      </Section>

      <Section title="Social networks" hint="Tap a channel to add it">
        <View style={s.wrap}>{BUSINESS_SOCIALS.map((x) => <Chip key={x.id} label={x.label} onPress={() => socials.length < 20 && set("socials", [...socials, { network: x.id, url: "" }])} />)}</View>
        {socials.map((x, i) => {
          const meta = BUSINESS_SOCIALS.find((m) => m.id === x.network);
          return (
            <View key={i} style={{ marginTop: 8 }}>
              <Field label={meta?.label ?? x.network} error={err(`socials.${i}.url`)}>
                <View style={[s.row, { gap: 8 }]}>
                  <Input style={{ flex: 1 }} value={x.url} autoCapitalize="none" keyboardType="url" placeholder="https://…" accessibilityLabel={`${meta?.label ?? "Channel"} link`} onChangeText={(t) => set("socials", socials.map((y, j) => (j === i ? { ...y, url: t } : y)))} />
                  <Pressable accessibilityRole="button" accessibilityLabel={`Remove ${meta?.label ?? "channel"}`} onPress={() => set("socials", socials.filter((_, j) => j !== i))}><Text style={{ color: colors.danger, fontSize: 18, paddingHorizontal: 6 }}>✕</Text></Pressable>
                </View>
              </Field>
            </View>
          );
        })}
      </Section>

      <Section title="Welcome screen" hint="Your logo, shown full-screen while the page opens">
        <ImagePickerField label="Welcome screen image" hint="Shown for about a second when someone scans." aspect={[1, 1]} fileId={value.welcomeFileId ?? ""} onChange={(id) => set("welcomeFileId", id)} />
      </Section>
      {showErrors && errors._ ? <Text style={s.error}>{errors._}</Text> : null}
    </View>
  );
}
