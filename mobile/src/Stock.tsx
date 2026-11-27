import { filterParts, stockStatus, type BoxSummary, type InventorySnapshot, type PartSummary } from '@uwat/shared';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from './api';
import { PartSheet } from './PartSheet';
import { colours, fonts } from './theme';

/** Picks up stock changed from the website or another phone while this is open. */
const POLL_MS = 15000;
/** Stands for the bags that haven't been put in a box, as on the website. */
const NO_BOX = 'none';

const count = (value: number, word: string, plural = `${word}s`) => `${value} ${value === 1 ? word : plural}`;

const byCode = (a: BoxSummary, b: BoxSummary) => a.code.localeCompare(b.code, undefined, { numeric: true });

/** How many of a part are in one box, or in no box. Null means everywhere. */
function quantityIn(part: PartSummary, boxId: string | null): number {
  if (boxId === null) return part.total;
  return part.bags
    .filter((bag) => (boxId === NO_BOX ? bag.box === null : bag.box?.id === boxId))
    .reduce((sum, bag) => sum + bag.quantity, 0);
}

function whereText(part: PartSummary): string {
  if (part.bags.length === 0) return 'No bags left';
  const codes = [...new Set(part.bags.map((bag) => bag.box?.code ?? 'No box'))];
  return codes.join(', ');
}

/** The inventory to look through, like the website: every box, what's in each, and search. */
export function Stock() {
  const [snapshot, setSnapshot] = useState<InventorySnapshot | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  // A box id, NO_BOX, or null for the list of boxes.
  const [openBox, setOpenBox] = useState<string | null>(null);
  const [sheetPartId, setSheetPartId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setSnapshot(await api<InventorySnapshot>('/api/inventory'));
      setProblem(null);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Couldn't load the inventory.");
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(timer);
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  const boxes = useMemo(() => [...(snapshot?.boxes ?? [])].sort(byCode), [snapshot]);
  const looseBags = useMemo(
    () => (snapshot?.parts ?? []).reduce((sum, part) => sum + part.bags.filter((bag) => bag.box === null).length, 0),
    [snapshot],
  );
  const box = openBox && openBox !== NO_BOX ? (boxes.find((b) => b.id === openBox) ?? null) : null;
  const showingParts = openBox !== null || query.trim() !== '';
  const parts = useMemo(
    () => (showingParts ? filterParts(snapshot?.parts ?? [], { query, boxId: openBox }, 'name') : []),
    [showingParts, snapshot, query, openBox],
  );

  const search = (
    <TextInput
      style={styles.search}
      value={query}
      onChangeText={setQuery}
      placeholder={box ? `Search ${box.code}` : 'Search: 10k 0603, op amp, LM323'}
      placeholderTextColor={colours.faint}
      accessibilityLabel="Search parts"
      autoCapitalize="none"
      autoCorrect={false}
      clearButtonMode="while-editing"
      returnKeyType="search"
    />
  );

  const refreshControl = <RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} tintColor={colours.gold} />;

  if (!snapshot) {
    return (
      <View style={styles.fill}>
        {problem ? (
          <View style={styles.padded}>
            <Text style={styles.problem}>{problem}</Text>
            <Pressable style={styles.button} onPress={() => void load()} accessibilityRole="button">
              <Text style={styles.buttonText}>Try again</Text>
            </Pressable>
          </View>
        ) : (
          <ActivityIndicator color={colours.gold} style={styles.padded} />
        )}
      </View>
    );
  }

  return (
    <View style={styles.fill}>
      {openBox ? (
        <View style={styles.boxHead}>
          <Pressable
            onPress={() => {
              setOpenBox(null);
              setQuery('');
            }}
            accessibilityRole="button"
            hitSlop={12}
          >
            <Text style={styles.link}>‹ All boxes</Text>
          </Pressable>
          <Text style={styles.boxTitle}>
            {box ? box.code : 'Not in a box'}
            {box?.label ? <Text style={styles.boxTitleLabel}>  {box.label}</Text> : null}
          </Text>
          <Text style={styles.note}>
            {box ? count(box.bagCount, 'bag') : count(looseBags, 'bag')} · {count(parts.length, 'part')}
            {query.trim() ? ' match' : ''}
          </Text>
        </View>
      ) : null}
      <View style={styles.padded}>{search}</View>
      {problem ? <Text style={[styles.problem, styles.padded]}>{problem}</Text> : null}

      {showingParts ? (
        <FlatList
          data={parts}
          keyExtractor={(part) => part.id}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          refreshControl={refreshControl}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <Text style={[styles.note, styles.padded, styles.empty]}>
              {query.trim() ? 'No parts match. Try fewer words.' : 'Nothing in this box yet.'}
            </Text>
          }
          renderItem={({ item }) => {
            const here = quantityIn(item, openBox);
            const out = stockStatus(item) === 'out';
            const elsewhere = openBox !== null && item.total > here;
            return (
              <Pressable
                style={styles.row}
                onPress={() => setSheetPartId(item.id)}
                accessibilityRole="button"
                accessibilityHint="Opens its bags"
                testID="part-row"
              >
                <View style={styles.rowText}>
                  <Text style={styles.partName} numberOfLines={2}>
                    {item.description}
                  </Text>
                  <Text style={styles.partNumber} numberOfLines={1}>
                    {item.partNumber ?? item.mfrPartNumber}
                    {openBox === null ? `  ·  ${whereText(item)}` : ''}
                  </Text>
                </View>
                <View style={styles.qty}>
                  <Text style={[styles.qtyNumber, out && styles.qtyOut]}>{here}</Text>
                  {elsewhere ? <Text style={styles.qtyNote}>{item.total} in all</Text> : null}
                </View>
              </Pressable>
            );
          }}
        />
      ) : (
        <FlatList
          data={boxes}
          keyExtractor={(b) => b.id}
          keyboardShouldPersistTaps="handled"
          refreshControl={refreshControl}
          contentContainerStyle={styles.list}
          ListHeaderComponent={
            <Text style={[styles.note, styles.summary]}>
              {count(snapshot.parts.length, 'part')} in {count(boxes.length, 'box', 'boxes')}
            </Text>
          }
          ListEmptyComponent={<Text style={[styles.note, styles.padded]}>No boxes yet. Add them under Boxes on the website.</Text>}
          ListFooterComponent={
            looseBags > 0 ? (
              <Pressable style={[styles.row, styles.looseRow]} onPress={() => setOpenBox(NO_BOX)} accessibilityRole="button">
                <Text style={styles.looseText}>Not in a box</Text>
                <Text style={styles.count}>{count(looseBags, 'bag')}</Text>
              </Pressable>
            ) : undefined
          }
          renderItem={({ item }) => (
            <Pressable
              style={styles.row}
              onPress={() => setOpenBox(item.id)}
              accessibilityRole="button"
              accessibilityLabel={`Box ${item.code}${item.label ? `, ${item.label}` : ''}, ${count(item.bagCount, 'bag')}`}
            >
              <Text style={styles.code}>{item.code}</Text>
              <Text style={styles.label} numberOfLines={1}>
                {item.label ?? ''}
              </Text>
              <Text style={styles.count}>{count(item.bagCount, 'bag')}</Text>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          )}
        />
      )}

      <PartSheet partId={sheetPartId} onClose={() => setSheetPartId(null)} onChanged={() => void load()} />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  padded: { paddingHorizontal: 16 },
  list: { paddingBottom: 24 },
  note: { color: colours.muted, fontFamily: fonts.body, fontSize: 14 },
  summary: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 8 },
  empty: { marginTop: 14 },
  problem: { marginTop: 8, color: colours.danger, fontFamily: fonts.body, fontSize: 14 },
  button: { alignItems: 'center', justifyContent: 'center', height: 48, marginTop: 18, backgroundColor: colours.gold },
  buttonText: { color: colours.ink, fontFamily: fonts.bold, fontSize: 16 },
  link: { color: colours.gold, fontFamily: fonts.bold, fontSize: 15 },
  search: {
    height: 44,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colours.lineStrong,
    backgroundColor: colours.control,
    color: colours.white,
    fontFamily: fonts.body,
    fontSize: 16,
  },
  boxHead: { paddingHorizontal: 16, paddingBottom: 10, gap: 4 },
  boxTitle: { marginTop: 4, color: colours.gold, fontFamily: fonts.display, fontSize: 28 },
  boxTitleLabel: { color: colours.text, fontFamily: fonts.medium, fontSize: 16 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: colours.line,
    backgroundColor: colours.raised,
  },
  code: { color: colours.gold, fontFamily: fonts.display, fontSize: 20 },
  label: { flex: 1, color: colours.text, fontFamily: fonts.body, fontSize: 15 },
  count: { color: colours.faint, fontFamily: fonts.body, fontSize: 13 },
  chevron: { color: colours.faint, fontFamily: fonts.body, fontSize: 22 },
  looseRow: { justifyContent: 'space-between', borderStyle: 'dashed', borderColor: colours.lineStrong },
  looseText: { color: colours.text, fontFamily: fonts.medium, fontSize: 15 },
  rowText: { flex: 1 },
  partName: { color: colours.white, fontFamily: fonts.medium, fontSize: 15 },
  partNumber: { marginTop: 2, color: colours.faint, fontFamily: fonts.body, fontSize: 13 },
  qty: { alignItems: 'flex-end', minWidth: 48 },
  qtyNumber: { color: colours.white, fontFamily: fonts.display, fontSize: 20 },
  qtyOut: { color: colours.danger },
  qtyNote: { color: colours.faint, fontFamily: fonts.body, fontSize: 12 },
});
