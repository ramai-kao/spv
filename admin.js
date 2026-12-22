// Menu: kelola user, izin folder, pindah, sampah. Hak akses tetap diperiksa server.
function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids); return e;
}
const select = (pairs, value) => {
  const s = el('select', { className: 'btn' }, ...pairs.map(([v, t]) => new Option(t, v)));
  if (value !== undefined) s.value = value;
  return s;
};
function panel(title, ...kids) {
  $('dlg').replaceChildren(el('h3', { textContent: title }), ...kids,
    el('div', { className: 'row' }, button('Tutup', () => $('dlg').close(), 'p')));
  if (!$('dlg').open) $('dlg').showModal();
}
async function run(fn) {
  try { await fn(); }
  catch (e) { alert(e.message === 'KONFLIK' ? 'Sudah diubah orang lain. Tekan Sinkron lalu ulangi.' : e.message); }
}

async function userForm(me, u) {
  const username = el('input', { placeholder: 'Username', value: u?.username || '', readOnly: !!u, autocapitalize: 'none' });
  const name = el('input', { placeholder: 'Nama', value: u?.name || '' });
  const password = el('input', { placeholder: u ? 'Password baru (kosongkan jika tetap)' : 'Password (min. 8)', type: 'password' });
  const roles = me.role === 'superadmin' ? ['viewer', 'editor', 'admin', 'superadmin'] : ['viewer', 'editor'];
  const role = select(roles.map(r => [r, r]), u?.role || 'viewer');
  const status = select([['active', 'Aktif'], ['inactive', 'Nonaktif']], u?.status || 'active');
  panel(u ? 'Ubah user' : 'User baru', el('div', { className: 'row', style: 'flex-direction:column' },
    username, name, password, role, status,
    button('Simpan', () => run(async () => {
      await api('users.save', { username: username.value, name: name.value, password: password.value, role: role.value, status: status.value });
      await userList(me);
    }), 'p')));
}

async function userList(me) {
  const users = await api('users.list');
  panel('Kelola user', button('Tambah user', () => userForm(me), 'p'),
    ...users.map(u => el('div', { className: 'row' }, button(`${u.username} · ${u.role} · ${u.status}`,
      () => u.username === me.username ? alert('Akun sendiri: pakai Ganti password') : userForm(me, u)))));
}

async function permissionForm() {
  const users = (await api('users.list')).filter(u => !['admin', 'superadmin'].includes(u.role));
  const who = select(users.map(u => [u.username, u.username]));
  const level = select([['viewer', 'Lihat saja'], ['editor', 'Bisa mengubah'], ['none', 'Tidak boleh lihat'], ['', 'Ikuti role']]);
  panel('Izin folder ini', el('div', { className: 'row' }, who, level),
    button('Terapkan', () => run(async () => {
      await api('permissions.set', { folderId: folder, username: who.value, level: level.value });
      alert('Izin disimpan');
    }), 'p'));
}

async function moveForm(item) {
  const folders = (await all('files')).filter(f => f.size < 0 && f.id !== item.id);
  const target = select([['', 'Galeri (utama)'], ...folders.map(f => [f.id, f.name])], item.folderId || '');
  panel('Pindahkan ' + item.name, target, button('Pindah', () => run(async () => {
    await api('files.update', { id: item.id, folderId: target.value, baseVersion: item.version });
    $('dlg').close(); sync();
  }), 'p'));
}

async function trash(me) {
  const items = await api('files.trash');
  panel('Sampah', ...(items.length ? [] : [el('p', { textContent: 'Kosong' })]),
    ...items.map(f => el('div', { className: 'row' }, el('span', { textContent: f.name }),
      button('Pulihkan', () => run(async () => { await api('files.restore', { id: f.id }); sync(); await trash(me); })),
      ...(me.role === 'superadmin' ? [button('Hapus permanen', () => confirm('Hapus permanen ' + f.name + '?') &&
        run(async () => { await api('files.purge', { id: f.id }); await trash(me); }))] : []))));
}

async function menu() {
  await run(async () => {
    const me = await api('me');
    const boss = ['admin', 'superadmin'].includes(me.role);
    const here = folder && await get('files', folder);
    const list = [button('Sampah', () => run(() => trash(me)))];
    if (boss) list.push(button('Kelola user', () => run(() => userList(me))));
    if (here) {
      if (boss) list.push(button('Izin folder ini', () => run(permissionForm)));
      list.push(
        button('Ganti nama folder', () => {
          const name = prompt('Nama baru', here.name);
          if (name) run(async () => { await api('files.update', { id: here.id, name, baseVersion: here.version }); $('dlg').close(); sync(); });
        }),
        button('Pindah folder', () => run(() => moveForm(here))),
        button('Hapus folder', () => confirm('Pindahkan folder ke sampah?') &&
          run(async () => { await api('files.delete', { id: here.id }); $('dlg').close(); sync(); })));
    }
    panel('Menu', el('div', { className: 'row', style: 'flex-direction:column' }, ...list));
  });
}
$('menu').onclick = menu;
