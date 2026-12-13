import { describe, expect, it } from 'vitest';
import { buildXml, parseXml, XmlError } from './xml';
import { csvToObjects, objectsToCsv, parseCsvRows } from './csv';
import { globBase, globToRegExp, hasGlob } from './glob';

describe('xml', () => {
  it('xml2js varsayılan biçimi: kök adı, nitelik $, metin _, tekrarlayanlar dizi', () => {
    const x = parseXml('<?xml version="1.0"?><lib><book id="1" lang="tr">Dune</book><book id="2">Emma</book><name>Kütüphane</name><empty/></lib>');
    expect(x).toEqual({ lib: { book: [{ $: { id: '1', lang: 'tr' }, _: 'Dune' }, { $: { id: '2' }, _: 'Emma' }], name: 'Kütüphane', empty: '' } });
  });
  it('varlıklar, CDATA, yorum; boşluk metinleri yok sayılır', () => {
    expect(parseXml('<a>\n  <!-- x -->\n  <b>1 &lt; 2 &amp; &#65;</b>\n  <c><![CDATA[<raw>]]></c>\n</a>')).toEqual({ a: { b: '1 < 2 & A', c: '<raw>' } });
  });
  it('seçenekler: explicitArray, mergeAttrs, explicitRoot=false', () => {
    expect(parseXml('<a x="1"><b>t</b></a>', { explicitArray: true, mergeAttrs: true, explicitRoot: false })).toEqual({ x: ['1'], b: ['t'] });
  });
  it('bozuk XML hata verir; DTD varlıkları açılmaz', () => {
    expect(() => parseXml('<a><b></a>')).toThrow(XmlError);
    expect(() => parseXml('metin')).toThrow(/Non-whitespace/);
    expect(parseXml('<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><a>&x;</a>')).toEqual({ a: '&x;' });
  });
  it('buildXml: xml2js biçimi, tek anahtar kök olur, aksi hâlde root ile sarılır', () => {
    expect(buildXml({ lib: { book: [{ $: { id: '1' }, _: 'Dune' }, 'Emma'] } }, { headless: true })).toBe('<lib>\n  <book id="1">Dune</book>\n  <book>Emma</book>\n</lib>');
    expect(buildXml({ a: 1, b: 'x<y' }, { headless: true })).toBe('<root>\n  <a>1</a>\n  <b>x&lt;y</b>\n</root>');
    expect(buildXml({ a: 1 })).toMatch(/^<\?xml version="1.0" encoding="UTF-8" standalone="yes"\?>\n<a>1<\/a>$/);
  });
  it('gidiş-dönüş', () => {
    const o = { r: { i: [{ $: { k: 'v' }, _: 'x' }, { $: { k: 'w' }, _: 'y' }] } };
    expect(parseXml(buildXml(o, { headless: true }))).toEqual(o);
  });
});

describe('csv', () => {
  it('tırnaklı alan, çift tırnak, alan içi satır sonu, CRLF', () => {
    expect(parseCsvRows('a,"b,1","c ""q"""\r\n"x\ny",2,3\r\n')).toEqual([['a', 'b,1', 'c "q"'], ['x\ny', '2', '3']]);
  });
  it('başlık satırı / başlıksız / fromLine', () => {
    expect(csvToObjects('ad,yas\nAli,3\nVeli,4')).toEqual([{ ad: 'Ali', yas: '3' }, { ad: 'Veli', yas: '4' }]);
    expect(csvToObjects('Ali,3', { headerRow: false })).toEqual([{ 0: 'Ali', 1: '3' }]);
    expect(csvToObjects('yorum\nad,yas\nAli,3', { fromLine: 1 })).toEqual([{ ad: 'Ali', yas: '3' }]);
  });
  it('objectsToCsv: birleşik sütunlar, kaçış, ayırıcı', () => {
    expect(objectsToCsv([{ a: 1, b: 'x,y' }, { a: 2, c: 'q"r' }])).toBe('a,b,c\n1,"x,y",\n2,,"q""r"');
    expect(objectsToCsv([{ a: 1 }], { delimiter: ';', header: false })).toBe('1');
  });
  it('kapanmamış tırnak hata verir', () => { expect(() => parseCsvRows('a,"b')).toThrow(/not closed/); });
});

describe('glob', () => {
  it('kalıp eşleştirme', () => {
    expect(globToRegExp('/t/*.txt').test('/t/a.txt')).toBe(true);
    expect(globToRegExp('/t/*.txt').test('/t/sub/a.txt')).toBe(false);
    expect(globToRegExp('/t/**/*.txt').test('/t/x/y/a.txt')).toBe(true);
    expect(globToRegExp('/t/{a,b}.md').test('/t/b.md')).toBe(true);
    expect(globToRegExp('/t/a?.md').test('/t/ab.md')).toBe(true);
    expect(globToRegExp('/t/a.b').test('/t/axb')).toBe(false);
  });
  it('taban dizin ve kalıp tespiti', () => {
    expect(globBase('/home/u/veri/*.csv')).toBe('/home/u/veri');
    expect(hasGlob('/a/b.txt')).toBe(false);
  });
});
