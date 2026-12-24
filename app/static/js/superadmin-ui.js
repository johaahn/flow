// UI super-admin : liste des cabinets + création/onboard (+ restauration optionnelle).
const $ = (id) => document.getElementById(id);

async function api(path, opts = {}) {
  const r = await fetch(path, opts);
  const body = await r.json().catch(() => ({}));
  return { status: r.status, body };
}

async function refresh() {
  const { body } = await api('/api/superadmin/cabinets');
  const tbody = document.querySelector('#cabinets-table tbody');
  tbody.innerHTML = '';
  for (const cab of body.cabinets || []) {
    const { body: e } = await api(`/api/superadmin/cabinets/${cab.id}/empty`);
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>${cab.id}</td><td></td><td>${cab.users}</td><td>${cab.clients}</td>
      <td>${cab.size_bytes}</td><td>${e.empty ? 'oui' : 'non'}</td><td></td>`;
    tr.children[1].textContent = cab.name;
    const actions = tr.children[6];
    const del = document.createElement('button');
    del.textContent = 'Supprimer';
    del.onclick = async () => {
      if (!confirm(`Supprimer le cabinet ${cab.id} ?`)) return;
      await api(`/api/superadmin/cabinets/${cab.id}/delete`, { method: 'POST' });
      refresh();
    };
    actions.appendChild(del);
    tbody.appendChild(tr);
  }
}

$('ob-restore').addEventListener('change', (ev) => {
  $('ob-backup').disabled = !ev.target.checked;
});

$('onboard-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const msg = $('onboard-msg');
  msg.textContent = '';
  const r = await api('/api/superadmin/cabinets/onboard', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: $('ob-name').value.trim(),
      admin_username: $('ob-admin').value.trim(),
      serial: $('ob-serial').value.trim(),
      spki_b64: $('ob-spki').value.trim(),
      cert_der_b64: $('ob-cert').value.trim(),
    }),
  });
  if (!r.body.ok) { msg.textContent = 'Erreur: ' + (r.body.error || r.status); return; }
  const cid = r.body.cabinet_id;
  if ($('ob-restore').checked && $('ob-backup').files[0]) {
    const fd = new FormData();
    fd.append('file', $('ob-backup').files[0]);
    const r2 = await api(`/api/superadmin/cabinets/${cid}/restore`, { method: 'POST', body: fd });
    if (!r2.body.ok) { msg.textContent = `Cabinet créé (${cid}) mais restauration refusée : ${r2.body.error}`; refresh(); return; }
    msg.textContent = `Cabinet ${cid} créé et restauré.`;
  } else {
    msg.textContent = `Cabinet ${cid} créé (admin onboardé, aucune donnée restaurée).`;
  }
  refresh();
});

refresh();
