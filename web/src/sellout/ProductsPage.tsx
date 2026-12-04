import { FormEvent, useCallback, useEffect, useState } from 'react';
import { api, ApiError, Me, upload } from '../api';
import { can, Modal } from '../ResourcePage';
import { SERIES } from './model';
import { SketchCan } from './charts';
import './sellout.css';

type Product = { id: string; name: string; kind: 'own' | 'competitor'; brand: string | null; sku: string | null; aliases: string[]; color: string | null; units_per_box: number; active: boolean; image: string | null };

/** Catálogo maestro de productos del cliente (propios y de la competencia): lo usan Sell-out y los levantamientos en terreno. */
export function ProductsPage({ me }: { me: Me }) {
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [clientId, setClientId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    api<{ data: { id: string; legal_name: string; trade_name: string | null }[] }>('GET', 'organizations?per_page=500').then((r) => {
      const c = r.data.map((o) => ({ id: o.id, name: o.trade_name || o.legal_name }));
      setClients(c); setClientId((p) => p || c[0]?.id || '');
    }).catch((e) => setError(e.message));
  }, []);
  return (
    <section className="so">
      <header className="bar"><h1>Productos</h1>
        {clients.length > 1 && <select aria-label="Cliente" value={clientId} onChange={(e) => setClientId(e.target.value)} style={{ maxWidth: 260 }}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
      </header>
      {error && <p className="error">{error}</p>}
      {clientId ? <Products clientId={clientId} me={me} /> : <p className="muted">No hay clientes disponibles.</p>}
    </section>
  );
}

function Products({ clientId, me }: { clientId: string; me: Me }) {
  const edit = can(me, 'productos', 'editar');
  const create = can(me, 'productos', 'crear');
  const [kind, setKind] = useState<'' | 'own' | 'competitor'>('');
  const [list, setList] = useState<Product[]>([]);
  const [editing, setEditing] = useState<Product | 'new' | null>(null);
  const [bulk, setBulk] = useState(false);
  const [error, setError] = useState('');
  const load = useCallback(() => { api<Product[]>('GET', `products?organization_id=${clientId}${kind ? `&kind=${kind}` : ''}`).then(setList).catch((e) => setError(e.message)); }, [clientId, kind]);
  useEffect(load, [load]);
  return (
    <>
      <div className="so-maphead"><p className="hint" style={{ margin: 0, maxWidth: '70ch' }}>Cada producto tiene el nombre con que se muestra, su diseño (imagen PNG/WebP con fondo transparente) y las <b>equivalencias</b>: textos con que cada cadena lo nombra en sus archivos. Al cargar ventas, el producto se reconoce si el texto contiene alguna equivalencia.</p>
        <span style={{ display: 'flex', gap: 8 }}>{edit && <button onClick={() => setBulk(true)}>Cargar imágenes</button>}{create && <button className="primary" onClick={() => setEditing('new')}>+ Nuevo producto</button>}</span></div>
      <div className="so-tabs" role="tablist" style={{ margin: '12px 0' }}>{([['', 'Todos'], ['own', 'Propios'], ['competitor', 'Competencia']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={kind === k} onClick={() => setKind(k)}>{l}</button>)}</div>
      {error && <p className="error">{error}</p>}
      <div className="so-cans" style={{ justifyContent: 'flex-start', gap: 14 }}>
        {list.map((p, i) => (
          <button key={p.id} className="so-can" style={{ flex: '0 0 170px', border: '1px solid var(--border)', borderRadius: 8, padding: 12 }} onClick={() => edit && setEditing(p)} title={edit ? 'Editar' : undefined}>
            <span className="cimg">{p.image ? <img className="so-pav" src={p.image} alt={p.name} style={{ height: 112 }} /> : <SketchCan color={p.color ?? SERIES[i % SERIES.length]} level={0.6} w={44} h={112} />}</span>
            <strong>{p.name}{!p.active && ' (inactivo)'}</strong>
            {(p.brand || p.kind === 'competitor') && <span className="muted" style={{ fontSize: 12 }}>{[p.brand, p.kind === 'competitor' ? 'Competencia' : null].filter(Boolean).join(' · ')}</span>}
            <span className="muted" style={{ fontSize: 12 }}>{p.aliases.length ? p.aliases.join(' · ') : 'sin equivalencias'}</span>
            <span className="muted" style={{ fontSize: 12 }}>{p.units_per_box} un. por caja</span>
          </button>
        ))}
        {list.length === 0 && <p className="muted">Aún no hay productos. Agregue los del cliente antes de cargar ventas.</p>}
      </div>
      {bulk && <BulkImages clientId={clientId} onClose={() => { setBulk(false); load(); }} />}
      {editing && <ProductForm clientId={clientId} product={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
    </>
  );
}

function ProductForm({ clientId, product, onClose, onSaved }: { clientId: string; product: Product | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(product?.name ?? '');
  const [kind, setKind] = useState<'own' | 'competitor'>(product?.kind ?? 'own');
  const [brand, setBrand] = useState(product?.brand ?? '');
  const [sku, setSku] = useState(product?.sku ?? '');
  const [aliases, setAliases] = useState((product?.aliases ?? []).join(', '));
  const [color, setColor] = useState(product?.color ?? '#2a78d6');
  const [upb, setUpb] = useState(product?.units_per_box ?? 12);
  const [active, setActive] = useState(product?.active ?? true);
  const [image, setImage] = useState(product?.image ?? null);
  const [error, setError] = useState('');
  const fail = (e: unknown) => { const ae = e as ApiError; setError(Object.values(ae.errors ?? {}).flat().join(' ') || ae.message); };

  const save = async (e: FormEvent) => {
    e.preventDefault(); setError('');
    const body = { name, kind, brand: brand || null, sku: sku || null, aliases: aliases.split(',').map((a) => a.trim()).filter(Boolean), color, units_per_box: upb, active };
    try { product ? await api('PUT', `products/${product.id}`, body) : await api('POST', `products?organization_id=${clientId}`, body); onSaved(); } catch (e2) { fail(e2); }
  };
  const putImage = async (file?: File) => {
    if (!file || !product) return;
    const fd = new FormData(); fd.append('file', file);
    try { const r = await upload<Product>(`products/${product.id}/image`, fd); setImage(r.image); } catch (e) { fail(e); }
  };
  const del = async () => { if (!product || !confirm(`¿Eliminar «${product.name}»?`)) return; try { await api('DELETE', `products/${product.id}`); onSaved(); } catch (e) { fail(e); } };

  return (
    <Modal title={product ? 'Editar producto' : 'Nuevo producto'} onClose={onClose}>
      <form className="form" onSubmit={save}>
        <label><span>Nombre</span><input value={name} onChange={(e) => setName(e.target.value)} required maxLength={150} /></label>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <label><span>Tipo</span><select value={kind} onChange={(e) => setKind(e.target.value as 'own' | 'competitor')}><option value="own">Propio</option><option value="competitor">Competencia</option></select></label>
          <label><span>Marca</span><input value={brand} onChange={(e) => setBrand(e.target.value)} maxLength={120} /></label>
          <label><span>SKU / código</span><input value={sku} onChange={(e) => setSku(e.target.value)} maxLength={60} /></label>
        </div>
        <label><span>Equivalencias por cadena (separadas por coma)</span><input value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="entren, entrenubes 470" /></label>
        <p className="hint">Basta con un fragmento que identifique el producto en los archivos de las cadenas, p. ej. «MINGA».</p>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <label><span>Color</span><input type="color" value={color} onChange={(e) => setColor(e.target.value)} style={{ width: 70, padding: 2 }} /></label>
          <label><span>Unidades por caja</span><input type="number" min={1} value={upb} onChange={(e) => setUpb(+e.target.value)} style={{ width: 110 }} /></label>
          <label style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'end' }}><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} style={{ width: 'auto' }} /> Activo</label>
        </div>
        {product ? (
          <div><span className="muted" style={{ fontSize: 13 }}>Diseño del producto</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 6 }}>
              {image ? <img className="so-pav" src={image} alt={product.name} style={{ height: 90 }} /> : <SketchCan color={color} level={0.6} w={36} h={90} />}
              <label className="btn">Subir imagen<input type="file" accept="image/png,image/webp,image/jpeg" hidden onChange={(e) => putImage(e.target.files?.[0])} /></label>
              {image && <button type="button" onClick={async () => { try { await api('DELETE', `products/${product.id}/image`); setImage(null); } catch (e) { fail(e); } }}>Quitar</button>}
            </div></div>
        ) : <p className="hint">Guarde el producto y luego suba su imagen.</p>}
        {error && <p className="error">{error}</p>}
        <div className="buttons">{product && <button type="button" className="danger" onClick={del}>Eliminar</button>}<span style={{ flex: 1 }} /><button type="button" onClick={onClose}>Cancelar</button><button className="primary">Guardar</button></div>
      </form>
    </Modal>
  );
}


type BulkItem = { file: string; status: 'ok' | 'sin_producto' | 'ambiguo' | 'repetido' | 'error'; product?: string; message?: string };

/** Carga masiva de imágenes: archivos sueltos o .zip, nombrados con el SKU del producto (301208.png). Se envían en tandas para no exceder el límite del servidor. */
function BulkImages({ clientId, onClose }: { clientId: string; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [items, setItems] = useState<BulkItem[] | null>(null);
  const [error, setError] = useState('');
  const run = async (list: FileList | null) => {
    if (!list?.length) return;
    setBusy(true); setError(''); setItems(null);
    const files = Array.from(list);
    const batches: File[][] = [];
    let cur: File[] = []; let size = 0;
    for (const f of files) {
      if (f.name.toLowerCase().endsWith('.zip')) { batches.push([f]); continue; }
      if (cur.length && (size + f.size > 3_500_000 || cur.length >= 40)) { batches.push(cur); cur = []; size = 0; }
      cur.push(f); size += f.size;
    }
    if (cur.length) batches.push(cur);
    const all: BulkItem[] = [];
    try {
      for (let i = 0; i < batches.length; i++) {
        setProgress(`Enviando ${i + 1} de ${batches.length}…`);
        const fd = new FormData();
        for (const f of batches[i]) f.name.toLowerCase().endsWith('.zip') ? fd.append('file', f) : fd.append('files[]', f);
        const r = await upload<{ items: BulkItem[] }>(`products/images?organization_id=${clientId}`, fd);
        all.push(...r.items);
      }
    } catch (e) { setError((e as ApiError).message + (all.length ? ' (las tandas anteriores sí se cargaron)' : '')); }
    setItems(all); setProgress(''); setBusy(false);
  };
  const ok = items?.filter((i) => i.status === 'ok').length ?? 0;
  const bad = items?.filter((i) => i.status !== 'ok') ?? [];
  return (
    <Modal title="Cargar imágenes de productos" onClose={onClose}>
      <p className="hint">El nombre de cada archivo debe ser el <b>SKU</b> del producto (p. ej. <code>301208.png</code> → producto con SKU 301208). Puede elegir muchas imágenes a la vez o un .zip. Una imagen nueva reemplaza la anterior.</p>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
        <label className="btn">Elegir imágenes<input type="file" multiple accept="image/png,image/webp,image/jpeg" hidden disabled={busy} onChange={(e) => { run(e.target.files); e.target.value = ''; }} /></label>
        <label className="btn">Elegir .zip<input type="file" accept=".zip,application/zip" hidden disabled={busy} onChange={(e) => { run(e.target.files); e.target.value = ''; }} /></label>
      </div>
      {busy && <p className="muted">{progress || 'Procesando…'}</p>}
      {error && <p className="error">{error}</p>}
      {items && <>
        <p><b>{ok}</b> imagen(es) asociada(s){bad.length > 0 && <>, <b>{bad.length}</b> no se pudieron asociar</>}.</p>
        {bad.length > 0 && <div style={{ maxHeight: 240, overflow: 'auto' }}><table className="table"><thead><tr><th>Archivo</th><th>Motivo</th></tr></thead><tbody>{bad.map((i, k) => <tr key={k}><td>{i.file}</td><td>{i.message}</td></tr>)}</tbody></table></div>}
      </>}
      <div className="buttons"><span style={{ flex: 1 }} /><button className="primary" onClick={onClose} disabled={busy}>Cerrar</button></div>
    </Modal>
  );
}
