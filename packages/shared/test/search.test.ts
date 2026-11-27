import { describe, expect, it } from 'vitest';
import type { PlacementView } from '../src/boards';
import { buildFacets, expandToken, filterParts, findTypedLines, judgeTyped } from '../src/search';
import type { PartSummary } from '../src/types';
import { stockStatus } from '../src/types';

let nextId = 0;
function part(overrides: Partial<PartSummary> & { description: string }): PartSummary {
  nextId += 1;
  return {
    id: `p${nextId}`,
    partNumber: null,
    mfrPartNumber: null,
    category: 'Other',
    package: null,
    minQty: null,
    notes: null,
    total: 10,
    bags: [],
    usedOn: [],
    updatedAt: '2026-11-05T00:00:00.000Z',
    ...overrides,
  };
}

function bag(code: string | null, project: string | null = null) {
  return {
    id: `b${code}`,
    quantity: 5,
    box: code ? { id: `box-${code}`, code } : null,
    project,
    tagUid: null,
    updatedAt: '2026-11-05T00:00:00.000Z',
  };
}

const opamp = part({ partNumber: 'LM323M-ND', description: 'IC OPAMP GP 4 CIRCUIT 14SOIC', category: 'ICs', package: 'SOIC-14', bags: [bag('B-07', 'BMS/EMBEDDED')] });
const r10k = part({ partNumber: '311-10KHRCT-ND', description: 'RES 10K OHM 1% 1/10W 0603', category: 'Resistors', package: '0603', bags: [bag('B-02')], total: 900 });
const r110k = part({ description: 'RES 110K OHM 1% 1/10W 0603', category: 'Resistors', package: '0603', bags: [bag('B-12')] });
const r4k7 = part({ description: 'RES 4.7K OHM 5% 1/8W 0805', category: 'Resistors', package: '0805', bags: [bag(null)], total: 0 });
const r470 = part({ description: 'RES 470 OHM 1% 1/10W 0603', category: 'Resistors', package: '0603', minQty: 20, total: 12 });
const cap = part({ description: 'CAP CER 0.1UF 50V X7R 0603', category: 'Capacitors', package: '0603' });
const cap25 = part({ description: 'CAP CER 1UF 25V X5R 0603', category: 'Capacitors', package: '0603' });
const all = [opamp, r10k, r110k, r4k7, r470, cap, cap25];

const ids = (parts: PartSummary[]) => parts.map((p) => p.id);

describe('filterParts', () => {
  it('needs every word to match, in any order', () => {
    expect(ids(filterParts(all, { query: '0603 10k' }))).toEqual([r10k.id]);
  });

  it('matches P/N, box and project too', () => {
    expect(ids(filterParts(all, { query: 'lm323' }))).toEqual([opamp.id]);
    expect(ids(filterParts(all, { query: 'b-07' }))).toEqual([opamp.id]);
    expect(ids(filterParts(all, { query: 'bms' }))).toEqual([opamp.id]);
  });

  it('finds "op amp" written as two words', () => {
    expect(ids(filterParts(all, { query: 'op amp' }))).toEqual([opamp.id]);
  });

  it("doesn't let 10k match 110K, or 5v match 25V", () => {
    expect(ids(filterParts(all, { query: '10k' }))).not.toContain(r110k.id);
    expect(ids(filterParts(all, { query: '5v' }))).toEqual([]);
  });

  it('understands everyday value shorthand', () => {
    expect(ids(filterParts(all, { query: '100n' }))).toEqual([cap.id]);
    expect(ids(filterParts(all, { query: '100nf' }))).toEqual([cap.id]);
    expect(ids(filterParts(all, { query: '4k7' }))).toEqual([r4k7.id]);
    expect(ids(filterParts(all, { query: '470r' }))).toEqual([r470.id]);
  });

  it('finds a part by its spot on a board', () => {
    const used = part({
      description: 'RES 10K',
      usedOn: [{ boardId: 'b', boardName: 'Stella Nova', revision: 'A', refs: ['R9', 'R10'] }],
    });
    expect(ids(filterParts([used, cap], { query: 'r10' }))).toEqual([used.id]);
    expect(ids(filterParts([used, cap], { query: 'stella' }))).toEqual([used.id]);
  });

  it('treats a lone letter as a whole word', () => {
    const usbC = part({ description: 'CONN RCPT USB-C 24POS SMD' });
    const microB = part({ description: 'CONN RCPT MICRO USB B 5POS SMD' });
    expect(ids(filterParts([usbC, microB], { query: 'usb c' }))).toEqual([usbC.id]);
    expect(ids(filterParts([usbC, microB], { query: 'usb b' }))).toEqual([microB.id]);
  });

  it('puts an exact part number first', () => {
    const similar = part({ partNumber: 'LM323M-ND-OLD', description: 'A first alphabetically' });
    expect(filterParts([similar, opamp], { query: 'lm323m-nd' })[0]?.id).toBe(opamp.id);
  });

  it('filters by category, package, project and box', () => {
    expect(filterParts(all, { category: 'Capacitors' })).toHaveLength(2);
    expect(filterParts(all, { package: '0805' })).toHaveLength(1);
    expect(ids(filterParts(all, { project: 'BMS/EMBEDDED' }))).toEqual([opamp.id]);
    expect(ids(filterParts(all, { boxId: 'box-B-02' }))).toEqual([r10k.id]);
    expect(ids(filterParts(all, { boxId: 'none' }))).toEqual([r4k7.id]);
  });

  it('counts out of stock as low, but not the other way round', () => {
    expect(ids(filterParts(all, { stock: 'out' }))).toEqual([r4k7.id]);
    expect(ids(filterParts(all, { stock: 'low' })).sort()).toEqual([r4k7.id, r470.id].sort());
  });

  it('sorts boxes in number order', () => {
    const sorted = filterParts([r110k, r10k, opamp], {}, 'box');
    expect(sorted.map((p) => p.bags[0]?.box?.code)).toEqual(['B-02', 'B-07', 'B-12']);
  });

  it('puts parts with no box last when sorting by box', () => {
    expect(filterParts([r470, opamp], {}, 'box')[0]?.id).toBe(opamp.id);
  });

  it("doesn't change the list it was given", () => {
    const input = [r110k, r10k];
    filterParts(input, {}, 'name');
    expect(input[0]?.id).toBe(r110k.id);
  });
});

describe('expandToken', () => {
  it('converts between capacitor units', () => {
    expect(expandToken('4U7')).toContain('4.7UF');
    expect(expandToken('100PF')).toContain('0.1NF');
    expect(expandToken('1UF')).toContain('1000NF');
  });
});

describe('buildFacets', () => {
  it('counts each project once per part', () => {
    const twoBags = part({ description: 'x', bags: [bag('B-01', 'BMS'), bag('B-02', 'BMS')] });
    expect(buildFacets([twoBags]).projects).toEqual([{ value: 'BMS', count: 1 }]);
  });

  it('leaves designator lists out of the project filter', () => {
    const listed = part({ description: 'x', bags: [bag('B-01', 'C2, C3, C16'), bag('B-02', 'BMS/EMBEDDED')] });
    expect(buildFacets([listed]).projects).toEqual([{ value: 'BMS/EMBEDDED', count: 1 }]);
  });

  it('sorts by most common', () => {
    expect(buildFacets(all).categories[0]).toEqual({ value: 'Resistors', count: 4 });
  });
});

describe('stockStatus', () => {
  it('flags out and low', () => {
    expect(stockStatus({ total: 0, minQty: null })).toBe('out');
    expect(stockStatus({ total: 5, minQty: 5 })).toBe('low');
    expect(stockStatus({ total: 6, minQty: 5 })).toBe('ok');
    expect(stockStatus({ total: 6, minQty: null })).toBe('ok');
  });
});

describe('values written with a space', () => {
  const ceramic = part({ description: 'Ceramic capacitor, 10 µF 50 V X7R, 1210', category: 'Capacitors' });
  const decoupling = part({ description: 'Decoupling capacitor, 0.1 µF 50 V X7R, 0805', category: 'Capacitors' });
  const feedback = part({ description: 'RFBB, sets 5.0 V out, 2.49 kΩ 1%, 0805', category: 'Resistors' });
  const shunt = part({ description: 'Current shunt, 20 mΩ 1%, metal strip, 1206', category: 'Resistors' });
  const bom = [ceramic, decoupling, feedback, shunt];

  it('finds them the way people type them', () => {
    expect(ids(filterParts(bom, { query: '10u' }))).toEqual([ceramic.id]);
    expect(ids(filterParts(bom, { query: '10uf 50v' }))).toEqual([ceramic.id]);
    expect(ids(filterParts(bom, { query: '100n' }))).toEqual([decoupling.id]);
    expect(ids(filterParts(bom, { query: '2.49k' }))).toEqual([feedback.id]);
    expect(ids(filterParts(bom, { query: '2k49' }))).toEqual([feedback.id]);
  });

  it('still keeps values apart', () => {
    expect(ids(filterParts(bom, { query: '1u' }))).toEqual([]);
    expect(ids(filterParts(bom, { query: '0v' }))).toEqual([]);
  });

  it('still finds the spaced form', () => {
    expect(ids(filterParts(bom, { query: '20 mΩ' }))).toEqual([shunt.id]);
  });
});

describe('typing on a board screen', () => {
  const view = (ref: string, extra: Partial<PlacementView>): PlacementView => ({
    ref,
    side: 'top',
    x: 0,
    y: 0,
    pads: [],
    packageGuess: null,
    dnp: false,
    value: null,
    bomDescription: null,
    bomPartNumber: null,
    bomMfrNumber: null,
    part: null,
    ...extra,
  });
  const monitor = {
    value: 'INA226AIDGSR',
    bomDescription: 'Current and voltage monitor, I2C, 0 to 36 V bus, VSSOP-10',
    bomPartNumber: '296-29034-1-ND',
    bomMfrNumber: 'INA226AIDGSR',
  };
  const tvs = {
    value: 'SMBJ16A',
    bomDescription: 'TVS diode, 16 V standoff, about 26 V clamp, unidirectional, SMB',
    bomPartNumber: 'SMBJ16ALFCT-ND',
    bomMfrNumber: 'SMBJ16A',
  };
  const bulk = {
    value: '47 µF 50 V',
    bomDescription: 'Bulk input capacitor, aluminum electrolytic, 47 µF 50 V, 6.3 mm radial',
    bomPartNumber: 'P124235-ND',
    bomMfrNumber: 'EEU-FR1H470',
  };
  const ceramic = {
    value: '47 µF 10 V',
    bomDescription: 'Ceramic capacitor, 47 µF 10 V X5R, 1206',
    bomPartNumber: '490-5528-1-ND',
    bomMfrNumber: 'GRM31CR61A476ME15L',
  };
  const spots = [
    view('U2', monitor),
    view('U3', monitor),
    view('D1', tvs),
    view('C1', bulk),
    view('C4', ceramic),
    view('C5', ceramic),
  ];

  it('takes a spot like a scan of its bag', () => {
    const typed = judgeTyped('u3', spots);
    expect(typed.kind).toBe('judged');
    if (typed.kind !== 'judged') return;
    expect(typed.judged.verdict.kind).toBe('fits');
    expect(typed.judged.typed).toEqual({ partNumber: '296-29034-1-ND', mfrPartNumber: 'INA226AIDGSR' });
  });

  it('finds a part from words in its name', () => {
    const typed = judgeTyped('TVS diode', spots);
    expect(typed.kind === 'judged' && typed.judged.verdict.kind === 'fits' && typed.judged.verdict.line.refs).toEqual(['D1']);
  });

  it('finds a part from the start of its number rather than calling it another board\'s', () => {
    const typed = judgeTyped('INA226', spots);
    expect(typed.kind === 'judged' && typed.judged.verdict.kind === 'fits' && typed.judged.verdict.line.refs).toEqual(['U2', 'U3']);
  });

  it('asks which one when the words fit several parts', () => {
    const typed = judgeTyped('47u', spots);
    expect(typed.kind).toBe('choose');
    if (typed.kind !== 'choose') return;
    expect(typed.lines.map((line) => line.refs)).toEqual([['C1'], ['C4', 'C5']]);
    expect(judgeTyped('47u 1206', spots)).toMatchObject({ kind: 'judged', judged: { verdict: { kind: 'fits' } } });
  });

  it('still takes an unknown part number as a part for another board', () => {
    const typed = judgeTyped('LM2596S-5.0', spots);
    expect(typed.kind === 'judged' && typed.judged.verdict.kind).toBe('not-here');
  });

  it('says so when nothing matches', () => {
    expect(judgeTyped('banana', spots)).toEqual({ kind: 'none' });
    expect(findTypedLines(spots, 'banana')).toEqual([]);
  });
});
