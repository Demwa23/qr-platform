import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { FlatList, RefreshControl, Text, View } from "react-native";
import { formatKes, SHOP_PAYMENT_STATUS_LABELS, SHOP_PAYMENT_STATUSES, type ShopPaymentStatus } from "@qr/shared";
import { PaymentRow, PaymentSummaryStats } from "../../components/Payments";
import { Chip, ErrorBox, Input, Loading, s } from "../../components/ui";
import { api, errorMessage } from "../../lib/session";

const PAGE = 30;

/** Every payment taken by the workspace's Pay codes, newest first, refreshing while open. */
export default function PaymentsScreen() {
  const [status, setStatus] = useState<ShopPaymentStatus | undefined>();
  const [search, setSearch] = useState("");
  const term = search.trim().length >= 3 ? search.trim() : undefined;
  const q = useInfiniteQuery({
    queryKey: ["shop-payments", "list", status, term],
    initialPageParam: 1,
    queryFn: ({ pageParam }) => api.shopPayments({ status, search: term, page: pageParam, pageSize: PAGE }),
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
    refetchInterval: 15_000,
  });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const first = q.data?.pages[0];
  return (
    <View style={s.screen}>
      <FlatList
        data={items}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ padding: 12 }}
        refreshControl={<RefreshControl refreshing={q.isRefetching && !q.isFetchingNextPage} onRefresh={() => { void q.refetch(); }} />}
        onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()}
        onEndReachedThreshold={0.4}
        ListHeaderComponent={
          <View>
            <PaymentSummaryStats />
            <Input value={search} onChangeText={setSearch} placeholder="Receipt, phone or reference" accessibilityLabel="Search payments" autoCapitalize="characters" clearButtonMode="while-editing" />
            <View style={[s.wrap, { marginTop: 8 }]}>
              <Chip label="All" active={!status} onPress={() => setStatus(undefined)} />
              {SHOP_PAYMENT_STATUSES.map((st) => <Chip key={st} label={SHOP_PAYMENT_STATUS_LABELS[st]} active={status === st} onPress={() => setStatus(status === st ? undefined : st)} />)}
            </View>
            {first ? <Text style={[s.hint, { marginBottom: 6 }]}>{first.total.toLocaleString()} payment{first.total === 1 ? "" : "s"} · {formatKes(first.paidAmount)} received</Text> : null}
            {q.isPending ? <Loading /> : q.isError ? <ErrorBox message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : null}
          </View>
        }
        ListEmptyComponent={q.isPending || q.isError ? undefined : (
          <View style={s.card}><Text style={s.p}>No payments {status || term ? "match these filters" : "yet"}. Create a Pay code to start taking M-Pesa payments by QR.</Text></View>
        )}
        ListFooterComponent={q.isFetchingNextPage ? <Loading /> : undefined}
        renderItem={({ item }) => <PaymentRow p={item} />}
      />
    </View>
  );
}
