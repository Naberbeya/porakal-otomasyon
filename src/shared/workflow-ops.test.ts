import { describe, expect, it } from 'vitest';
import { NODE_TYPES, getNodeType } from '../nodes/registry';
import {
  connect, createNode, disconnect, incoming, nextPosition, parseClipboard, pasteInto, removeNode, renameNode,
  serializeSelection, tidyUp, uniqueName, type WorkflowDoc,
} from './workflow-ops';

const empty = (): WorkflowDoc => ({ name: 'w', nodes: [], connections: {}, settings: {}, pinData: {} });
const add = (doc: WorkflowDoc, type: string, src?: string) => {
  const t = getNodeType(`n8n-nodes-base.${type}`)!;
  const n = createNode(t, nextPosition(doc, src), doc.nodes.map((x) => x.name));
  doc.nodes.push(n);
  if (src) connect(doc, src, n.name);
  return n.name;
};

describe('adlandırma', () => {
  it('n8n gibi sayı eki verir', () => {
    expect(uniqueName('Edit Fields', [])).toBe('Edit Fields');
    expect(uniqueName('Edit Fields', ['Edit Fields'])).toBe('Edit Fields1');
    expect(uniqueName('Edit Fields', ['Edit Fields', 'Edit Fields1'])).toBe('Edit Fields2');
    expect(uniqueName('Edit Fields1', ['Edit Fields1'])).toBe('Edit Fields2');
  });
  it('kayıt defterindeki varsayılan adlar gözlenen n8n adlarıyla aynı', () => {
    expect(getNodeType('n8n-nodes-base.manualTrigger')!.defaultName).toBe('When clicking ‘Execute workflow’');
    expect(getNodeType('n8n-nodes-base.set')!.defaultName).toBe('Edit Fields');
    expect(getNodeType('n8n-nodes-base.set')!.typeVersion).toBe(3.5);
    expect(new Set(NODE_TYPES.map((t) => t.type)).size).toBe(NODE_TYPES.length);
  });
});

describe('ekleme ve konum (gözlenen: [0,0], [224,0])', () => {
  it('ilk düğüm [0,0], çocuk 224 px sağda', () => {
    const d = empty();
    const a = add(d, 'manualTrigger'); const b = add(d, 'set', a);
    expect(d.nodes[0].position).toEqual([0, 0]);
    expect(d.nodes[1].position).toEqual([224, 0]);
    expect(d.connections).toEqual({ [a]: { main: [[{ node: b, type: 'main', index: 0 }]] } });
  });
  it('aynı çıkıştan ikinci çocuk altta açılır', () => {
    const d = empty();
    const a = add(d, 'manualTrigger'); add(d, 'set', a); add(d, 'code', a);
    expect(d.nodes[2].position).toEqual([224, 112]);
  });
});

describe('bağlantılar', () => {
  it('tetikleyiciye, kendine ve tekrar bağlanmaz', () => {
    const d = empty();
    const t = add(d, 'manualTrigger'); const s = add(d, 'set', t);
    expect(connect(d, s, t)).toBe(false);
    expect(connect(d, s, s)).toBe(false);
    expect(connect(d, t, s)).toBe(false); // zaten var
  });
  it('If ikinci çıkışına bağlanır, olmayan çıkışa bağlanmaz', () => {
    const d = empty();
    const t = add(d, 'manualTrigger'); const i = add(d, 'if', t); const c = add(d, 'code');
    expect(connect(d, i, c, 1)).toBe(true);
    expect(d.connections[i].main).toEqual([[], [{ node: c, type: 'main', index: 0 }]]);
    expect(connect(d, i, c, 2)).toBe(false);
  });
  it('bağlantıyı koparır ve boş kayıtları temizler', () => {
    const d = empty();
    const t = add(d, 'manualTrigger'); const s = add(d, 'set', t);
    disconnect(d, t, s);
    expect(d.connections).toEqual({});
  });
});

describe('silme ve yeniden adlandırma', () => {
  it('ortadaki düğümü silince n8n gibi çevresini onarır', () => {
    const d = empty();
    const a = add(d, 'manualTrigger'); const b = add(d, 'set', a); const c = add(d, 'code', b);
    removeNode(d, b);
    expect(d.nodes.map((n) => n.name)).toEqual([a, c]);
    expect(d.connections).toEqual({ [a]: { main: [[{ node: c, type: 'main', index: 0 }]] } });
  });
  it('yeniden adlandırma bağlantı anahtarlarını ve hedefleri günceller', () => {
    const d = empty();
    const a = add(d, 'manualTrigger'); const b = add(d, 'set', a);
    expect(renameNode(d, b, 'Alanlar')).toBe('Alanlar');
    expect(d.connections[a].main[0]![0].node).toBe('Alanlar');
    expect(renameNode(d, 'Alanlar', a)).toBe(`${a}1`);
    expect(incoming(d, `${a}1`)).toHaveLength(1);
  });
});

describe('pano', () => {
  it('seçimi n8n biçiminde serileştirir; yalnız iç bağlantılar kalır', () => {
    const d = empty();
    const a = add(d, 'manualTrigger'); const b = add(d, 'set', a); add(d, 'code', b);
    const clip = parseClipboard(serializeSelection(d, [a, b]))!;
    expect(clip.nodes).toHaveLength(2);
    expect(Object.keys(clip.connections)).toEqual([a]);
  });
  it('yapıştırınca yeni kimlik, benzersiz ad ve yeniden eşlenmiş bağlantı verir', () => {
    const d = empty();
    const a = add(d, 'manualTrigger'); const b = add(d, 'set', a);
    const clip = parseClipboard(serializeSelection(d, [a, b]))!;
    const added = pasteInto(d, clip);
    expect(added).toEqual([`${a}1`, `${b}1`]);
    expect(new Set(d.nodes.map((n) => n.id)).size).toBe(4);
    expect(d.connections[`${a}1`].main[0]![0].node).toBe(`${b}1`);
    expect(d.nodes[2].position).toEqual([40, 40]);
  });
  it('geçersiz metni reddeder', () => {
    expect(parseClipboard('merhaba')).toBeNull();
    expect(parseClipboard('{"nodes":[]}')).toBeNull();
    expect(parseClipboard('{"nodes":[{"x":1}]}')).toBeNull();
  });
});

describe('Tidy up', () => {
  it('sütunlara dizer', () => {
    const d = empty();
    const a = add(d, 'manualTrigger'); const b = add(d, 'set', a); const c = add(d, 'code', a);
    d.nodes.forEach((n) => { n.position = [999, 999]; });
    tidyUp(d);
    expect(d.nodes.find((n) => n.name === a)!.position).toEqual([0, 0]);
    expect(d.nodes.find((n) => n.name === b)!.position).toEqual([224, 0]);
    expect(d.nodes.find((n) => n.name === c)!.position).toEqual([224, 112]);
  });
});
