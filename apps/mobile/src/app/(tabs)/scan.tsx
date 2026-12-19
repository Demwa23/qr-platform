import * as Clipboard from "expo-clipboard";
import { CameraView, scanFromURLAsync, useCameraPermissions, type BarcodeScanningResult } from "expo-camera";
import * as ImagePicker from "expo-image-picker";
import { router, useIsFocused } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useRef, useState } from "react";
import { Alert, Linking, ScrollView, Text, View } from "react-native";
import { Button, Card, s } from "../../components/ui";
import { api, errorMessage } from "../../lib/session";
import { shortCodeFrom } from "../../lib/util";

type Result = { text: string; ownCodeId?: string; ownCodeName?: string };

/** Scan any QR code with the camera or from a photo; recognises this workspace's own short links. */
export default function Scan() {
  const focused = useIsFocused();
  const [perm, requestPerm] = useCameraPermissions();
  const [result, setResult] = useState<Result | null>(null);
  const handling = useRef(false);

  const handle = useCallback(async (text: string) => {
    if (handling.current) return;
    handling.current = true;
    const r: Result = { text };
    const code = shortCodeFrom(text);
    if (code) {
      try {
        const list = await api.listQr({ search: code, pageSize: 5 });
        const hit = list.items.find((q) => q.shortCode === code);
        if (hit) { r.ownCodeId = hit.id; r.ownCodeName = hit.name; }
      } catch { /* not ours or offline: show the raw result */ }
    }
    setResult(r);
  }, []);

  const onScanned = (e: BarcodeScanningResult) => { if (!result) void handle(e.data); };

  const fromPhoto = async () => {
    const pick = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
    if (pick.canceled || !pick.assets[0]) return;
    try {
      const found = await scanFromURLAsync(pick.assets[0].uri, ["qr"]);
      if (!found.length) return Alert.alert("No QR code found", "Try a sharper photo with the whole code visible.");
      handling.current = false;
      await handle(found[0].data);
    } catch (e) {
      Alert.alert("Could not read image", errorMessage(e));
    }
  };

  const again = () => { setResult(null); handling.current = false; };
  const isUrl = result ? /^https?:\/\//i.test(result.text) : false;
  const isOtherScheme = result ? /^(mailto:|tel:|smsto?:|geo:)/i.test(result.text) : false;

  if (result) {
    return (
      <ScrollView style={s.screen} contentContainerStyle={s.scroll}>
        <Card>
          <Text style={s.h2}>{result.ownCodeId ? "One of your codes" : "Scanned content"}</Text>
          {result.ownCodeName && <Text style={[s.p, { fontWeight: "600", marginBottom: 4 }]}>{result.ownCodeName}</Text>}
          <Text selectable style={s.p}>{result.text}</Text>
        </Card>
        {result.ownCodeId && <Button title="Open code details" onPress={() => router.push(`/code/${result.ownCodeId}`)} style={{ marginBottom: 8 }} />}
        {isUrl && <Button title="Open link" variant={result.ownCodeId ? "secondary" : "primary"} onPress={() => WebBrowser.openBrowserAsync(result.text)} style={{ marginBottom: 8 }} />}
        {isOtherScheme && <Button title="Open" onPress={() => Linking.openURL(result.text).catch(() => Alert.alert("No app can open this"))} style={{ marginBottom: 8 }} />}
        <Button title="Copy" variant="secondary" onPress={async () => { await Clipboard.setStringAsync(result.text); Alert.alert("Copied"); }} style={{ marginBottom: 8 }} />
        <Button title="Scan another" variant="secondary" onPress={again} />
      </ScrollView>
    );
  }

  if (!perm) return <View style={s.screen} />;
  if (!perm.granted) {
    return (
      <View style={[s.center, s.screen]}>
        <Text style={[s.p, { textAlign: "center", marginBottom: 12 }]}>Camera access is needed to scan QR codes.</Text>
        {perm.canAskAgain
          ? <Button title="Allow camera" onPress={requestPerm} />
          : <Button title="Open settings" onPress={() => Linking.openSettings()} />}
        <Button title="Scan from a photo instead" variant="secondary" onPress={fromPhoto} style={{ marginTop: 8 }} />
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      {focused && (
        <CameraView style={{ flex: 1 }} facing="back" barcodeScannerSettings={{ barcodeTypes: ["qr"] }} onBarcodeScanned={onScanned} />
      )}
      <View style={{ position: "absolute", top: "25%", alignSelf: "center", width: 240, height: 240, borderWidth: 3, borderColor: "#fff", borderRadius: 16 }} pointerEvents="none" />
      <View style={{ position: "absolute", bottom: 24, left: 16, right: 16 }}>
        <Text style={{ color: "#fff", textAlign: "center", marginBottom: 12 }}>Point the camera at a QR code</Text>
        <Button title="Scan from a photo" variant="secondary" onPress={fromPhoto} />
      </View>
    </View>
  );
}
