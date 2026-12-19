import { Pressable, Switch, Text, View } from "react-native";
import type { QrType } from "@qr/shared";
import { Chip, Field, Input, s } from "./ui";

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
          {text("address", "Address", { autoCapitalize: "words" })}{text("note", "Note", { multiline: true, autoCapitalize: "sentences" })}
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
  }
}

export { fromApiPayload, toApiPayload } from "../lib/payload";
