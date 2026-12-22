const API = 'https://script.google.com/macros/s/AKfycbxgn2hXp9x0cCnI38YNDq9Qu-R40Jqknr1pdToEDKXfsrbo1G588jhCPWUYf0Ii6rqN/exec';
const $ = id => document.getElementById(id);
let db, folder = '', busy = false;

/* IndexedDB */
const wait = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
function open() {
  const r = indexedDB.open('lentera', 1);
  r.onupgradeneeded = () => ['kv', 'files', 'queue', 'blobs'].forEach(n => r.result.createObjectStore(n));
  return wait(r);
}
const st = (n, m = 'readonly') => db.transaction(n, m).objectStore(n);
const get = (n, k) => wait(st(n).get(k));
const all = n => wait(st(n).getAll());
const put = (n, k, v) => wait(st(n, 'readwrite').put(v, k));
const del = (n, k) => wait(st(n, 'readwrite').delete(k));
const clear = n => wait(st(n, 'readwrite').clear());

async function api(action, data) {
  const res = await fetch(API, { method: 'POST',
    body: JSON.stringify({ action, data, token: await get('kv', 'token'), ...(action === 'login' ? data : {}) }) });
  const out = await res.json();
  if (out.ok) return out.data;
  if (out.error === 'SESI_HABIS') { await del('kv', 'token'); render(); }
  const err = new Error(out.error); err.server = true; throw err;
}
const toBlob = async d => (await fetch(`data:${d.mimeType};base64,${d.base64}`)).blob();
const toB64 = b => new Promise(ok => { const r = new FileReader(); r.onload = () => ok(r.result.split(',')[1]); r.readAsDataURL(b); });

/* Sinkron: kirim antrean dulu, lalu ambil perubahan */
async function sync() {
  if (busy || !navigator.onLine || !await get('kv', 'token')) return render();
  busy = true;
  try {
    for (const q of await all('queue')) {
      $('status').textContent = 'Mengunggah ' + q.name;
      try {
        await api('files.upload', { ...q, blob: undefined, base64: await toB64(q.blob) });
        await del('queue', q.opId);
      } catch (e) {
        if (!e.server || e.message === 'SESI_HABIS') throw e;
        await put('queue', q.opId, { ...q, error: e.message });
      }
    }
    const r = await api('files.sync', { since: await get('kv', 'cursor') || 0 });
    if (r.full) await clear('files');
    for (const f of r.items) await put('files', f.id, f);
    for (const id of r.removed) await del('files', id);
    // Hapus salinan offline dari file yang sudah tidak boleh dilihat.
    const ids = new Set((await all('files')).map(f => f.id));
    for (const k of await wait(st('blobs').getAllKeys())) if (!ids.has(k.slice(2))) await del('blobs', k);
    await put('kv', 'cursor', r.cursor);
    await put('kv', 'last', new Date().toLocaleString('id-ID'));
  } catch (e) {
    if (e.message !== 'SESI_HABIS') alert('Sinkron gagal: ' + e.message);
  } finally { busy = false; }
  render();
}

async function shrink(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 1048576) return file;
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const k = Math.min(1, ($('hq').checked ? 3500 : 2560) / Math.max(img.width, img.height));
  const c = document.createElement('canvas');
  c.width = img.width * k; c.height = img.height * k;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  const type = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
  const out = await new Promise(ok => c.toBlob(ok, type, $('hq').checked ? 0.92 : 0.85));
  if (out.size >= file.size) return file;
  return new File([out], type === 'image/jpeg' ? file.name.replace(/\.\w+$/, '.jpg') : file.name, { type });
}

async function add(e) {
  for (const original of [...e.target.files]) {
    const f = await shrink(original);
    if (f.size > 5 * 1048576) { alert(f.name + ' lebih dari 5 MB'); continue; }
    const opId = crypto.randomUUID();
    await put('queue', opId, { opId, folderId: folder, name: f.name, mimeType: f.type, blob: f });
  }
  e.target.value = '';
  sync();
}

/* Tampilan */
function button(text, fn, cls) {
  const b = document.createElement('button');
  b.textContent = text; b.className = cls || ''; b.onclick = fn;
  return b;
}
const image = blob => { const i = new Image(); i.src = URL.createObjectURL(blob); i.onload = () => URL.revokeObjectURL(i.src); i.alt = ''; return i; };

async function render() {
  const logged = !!await get('kv', 'token');
  $('login').hidden = logged; $('app').hidden = !logged;
  if (!logged) return;
  const files = await all('files'), queue = await all('queue');
  const here = files.find(f => f.id === folder);
  if (!here) folder = '';
  $('title').textContent = here ? here.name : 'Galeri';
  $('back').disabled = !folder;
  $('status').textContent = `${navigator.onLine ? 'Online' : 'Offline'} · sinkron: ${await get('kv', 'last') || 'belum'} · antre: ${queue.length}`;
  const tiles = queue.filter(q => q.folderId === folder).map(q =>
    button(q.name + (q.error ? ' · gagal: ' + q.error + ' (ketuk untuk buang)' : ' · menunggu'),
      async () => { if (confirm('Buang dari antrean?')) { await del('queue', q.opId); render(); } }));
  for (const f of files.filter(f => (f.folderId || '') === folder).sort((a, b) => a.size < 0 ? -1 : b.size < 0 ? 1 : b.updatedAt - a.updatedAt)) {
    const tile = button((f.size < 0 ? '📁 ' : '') + f.name, () => {
      if (f.size < 0) { folder = f.id; render(); } else show(f);
    });
    if (f.size >= 0) thumb(f, tile);
    tiles.push(tile);
  }
  $('grid').replaceChildren(...tiles);
}

async function thumb(f, tile) {
  let b = await get('blobs', 't:' + f.id);
  if (!b && navigator.onLine) {
    const d = await api('files.thumb', { id: f.id }).catch(() => null);
    if (d) await put('blobs', 't:' + f.id, b = await toBlob(d));
  }
  if (b) tile.prepend(image(b));
}

async function show(f) {
  let blob = await get('blobs', 'f:' + f.id);
  if (!blob) {
    if (!navigator.onLine) return alert('File ini belum disimpan offline');
    $('status').textContent = 'Mengunduh...';
    try { blob = await toBlob(await api('files.download', { id: f.id })); }
    catch (e) { return alert(e.message); }
  }
  const act = async (action, data) => {
    try { await api(action, data); $('dlg').close(); sync(); } catch (e) { alert(e.message); }
  };
  const link = document.createElement('a');
  link.textContent = 'Unduh'; link.className = 'btn'; link.download = f.name; link.href = URL.createObjectURL(blob);
  const row = document.createElement('div'); row.className = 'row';
  row.append(
    button('Simpan offline', async () => { await put('blobs', 'f:' + f.id, blob); alert('Tersimpan'); }),
    link,
    button('Pindah', () => moveForm(f)),
    button('Ganti nama', () => { const name = prompt('Nama baru', f.name); if (name) act('files.update', { id: f.id, name, baseVersion: f.version }); }),
    button('Hapus', () => { if (confirm('Pindahkan ke sampah?')) act('files.delete', { id: f.id }); }),
    button('Tutup', () => $('dlg').close(), 'p'));
  const title = document.createElement('p'); title.textContent = f.name;
  $('dlg').replaceChildren(title, ...(blob.type.startsWith('image/') ? [image(blob)] : []), row);
  $('dlg').showModal();
  render();
}

$('login').onsubmit = async e => {
  e.preventDefault();
  try {
    const r = await api('login', { username: $('u').value, password: $('p').value });
    if (await get('kv', 'user') !== r.user.username) for (const n of ['kv', 'files', 'queue', 'blobs']) await clear(n);
    await put('kv', 'user', r.user.username);
    await put('kv', 'token', r.token);
    $('p').value = ''; sync();
  } catch (err) { alert(err.message); }
};
$('cam').onchange = $('pick').onchange = add;
$('sync').onclick = sync;
$('back').onclick = async () => { folder = (await get('files', folder))?.folderId || ''; render(); };
$('mkdir').onclick = async () => {
  const name = prompt('Nama folder');
  if (name) try { await api('files.mkdir', { name, folderId: folder }); sync(); } catch (e) { alert(e.message); }
};
$('pass').onclick = async () => {
  const oldPassword = prompt('Password lama'), newPassword = oldPassword && prompt('Password baru (min. 8 karakter)');
  if (newPassword) try {
    await put('kv', 'token', (await api('password.change', { oldPassword, newPassword })).token);
    alert('Password diganti');
  } catch (e) { alert(e.message); }
};
$('out').onclick = async () => {
  if (!confirm('Keluar? Data offline dan antrean upload di HP ini akan dihapus.')) return;
  for (const n of ['kv', 'files', 'queue', 'blobs']) await clear(n);
  render();
};
addEventListener('online', sync);
addEventListener('offline', render);
(async () => {
  db = await open();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
  await render(); sync();
  setInterval(sync, 300000);
})();
