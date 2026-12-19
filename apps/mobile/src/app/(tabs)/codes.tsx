import { useInfiniteQuery } from "@tanstack/react-query";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { FlatList, Pressable, RefreshControl, Text, View } from "react-native";
import { QR_TYPE_LABELS, type QrCode, type QrKind, type QrStatus } from "@qr/shared";
import { Badge, Chip, ErrorBox, Input, Loading, QrPreview, s } from "../../components/ui";
import { api, errorMessage } from "../../lib/session";
import { statusTone } from "../../lib/util";

const PAGE = 20;

export default function Codes() {
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [kind, setKind] = useState<QrKind | undefined>();
  const [status, setStatus] = useState<QrStatus | undefined>();
  useEffect(() => { const t = setTimeout(() => setDebounced(search.trim()), 300); return () => clearTimeout(t); }, [search]);

  const q = useInfiniteQuery({
    queryKey: ["qr", "list", debounced, kind, status],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.listQr({ search: debounced || undefined, kind, status, page: pageParam, pageSize: PAGE, sort: "created_desc" }),
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const total = q.data?.pages[0]?.total ?? 0;

  return (
    <View style={s.screen}>
      <View style={{ padding: 12, paddingBottom: 4 }}>
        <Input value={search} onChangeText={setSearch} placeholder="Search by name or content" accessibilityLabel="Search codes" autoCapitalize="none" clearButtonMode="while-editing" />
        <View style={[s.wrap, { marginTop: 8 }]}>
          <Chip label="All" active={!kind && !status} onPress={() => { setKind(undefined); setStatus(undefined); }} />
          <Chip label="Dynamic" active={kind === "dynamic"} onPress={() => setKind(kind === "dynamic" ? undefined : "dynamic")} />
          <Chip label="Static" active={kind === "static"} onPress={() => setKind(kind === "static" ? undefined : "static")} />
          <Chip label="Paused" active={status === "paused"} onPress={() => setStatus(status === "paused" ? undefined : "paused")} />
          <Chip label="Archived" active={status === "archived"} onPress={() => setStatus(status === "archived" ? undefined : "archived")} />
        </View>
      </View>
      {q.isPending ? <Loading /> : q.isError ? (
        <View style={{ padding: 12 }}><ErrorBox message={errorMessage(q.error)} onRetry={() => q.refetch()} /></View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(c) => c.id}
          contentContainerStyle={{ padding: 12, paddingTop: 4 }}
          refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => { void q.refetch(); }} />}
          onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
          onEndReachedThreshold={0.4}
          ListHeaderComponent={<Text style={[s.hint, { marginBottom: 6 }]}>{total.toLocaleString()} code{total === 1 ? "" : "s"}</Text>}
          ListEmptyComponent={
            <View style={[s.card, { alignItems: "center" }]}>
              <Text style={s.p}>No QR codes {debounced || kind || status ? "match these filters" : "yet"}.</Text>
              <Pressable onPress={() => router.push("/(tabs)/create")}><Text style={{ color: "#2563eb", marginTop: 8 }}>Create your first code</Text></Pressable>
            </View>
          }
          ListFooterComponent={q.isFetchingNextPage ? <Loading /> : undefined}
          renderItem={({ item }) => <CodeRow code={item} />}
        />
      )}
    </View>
  );
}

function CodeRow({ code }: { code: QrCode }) {
  return (
    <Pressable onPress={() => router.push(`/code/${code.id}`)} style={({ pressed }) => [s.card, s.row, { opacity: pressed ? 0.8 : 1, marginBottom: 8 }]} accessibilityRole="button" accessibilityLabel={`Open ${code.name}`}>
      <QrPreview content={code.encodedContent} style={code.style} size={56} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={[s.p, { fontWeight: "600" }]} numberOfLines={1}>{code.name}</Text>
        <Text style={s.hint} numberOfLines={1}>{QR_TYPE_LABELS[code.type]} · {code.kind === "dynamic" ? code.shortUrl : "Static"}</Text>
        <View style={[s.row, { marginTop: 4, gap: 6 }]}>
          <Badge label={code.status} tone={statusTone(code.status)} />
          {code.kind === "dynamic" && <Text style={s.hint}>{code.scanCount.toLocaleString()} scan{code.scanCount === 1 ? "" : "s"}</Text>}
        </View>
      </View>
    </Pressable>
  );
}
