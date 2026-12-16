// EF-5 : recherche progressive (autocomplétion).
// Fonctions pures (testables en unité) + composant DOM réutilisable.

export function normalizeText(s) {
  return (s ?? '')
    .toString()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchSuggestions(query, items, getText) {
  const q = normalizeText(query);
  if (!q) return items.slice();
  const prefix = [];
  const sub = [];
  for (const item of items) {
    const t = normalizeText(getText(item));
    if (t.startsWith(q)) prefix.push(item);
    else if (t.includes(q)) sub.push(item);
  }
  return [...prefix, ...sub];
}

export function rankSuggestions(query, items, getText, recent = []) {
  const q = normalizeText(query);
  const recentRank = new Map(recent.map((v, i) => [normalizeText(v), i]));
  return items
    .map((item) => {
      const text = getText(item);
      const t = normalizeText(text);
      let tier = 2;
      if (!q || t.startsWith(q)) tier = 0;
      else if (t.includes(q)) tier = 1;
      return { item, tier, recent: recentRank.get(t) ?? Infinity, text };
    })
    .filter((x) => !q || x.tier < 2)
    .sort(
      (a, b) =>
        a.tier - b.tier ||
        a.recent - b.recent ||
        a.text.localeCompare(b.text, 'fr'),
    )
    .map((x) => x.item);
}

export function createAutocomplete({ input, getItems, getText, onSelect, placeholder = '' }) {
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('autocomplete', 'off');
  input.placeholder = placeholder;
  if (!input.id) input.id = `ac-${Math.random().toString(36).slice(2)}`;

  const list = document.createElement('ul');
  list.className = 'autocomplete-list';
  list.setAttribute('role', 'listbox');
  list.id = `${input.id}-list`;
  input.setAttribute('aria-controls', list.id);
  input.parentNode.appendChild(list);

  let open = false;
  let active = -1;
  let current = [];

  function render() {
    list.innerHTML = '';
    current = rankSuggestions(input.value, getItems(), getText);
    if (!open || current.length === 0) {
      list.hidden = true;
      input.setAttribute('aria-expanded', 'false');
      return;
    }
    const q = normalizeText(input.value);
    current.slice(0, 8).forEach((item, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.id = `${list.id}-opt-${i}`;
      const t = getText(item);
      const nt = normalizeText(t);
      const idx = q ? nt.indexOf(q) : -1;
      if (idx >= 0) {
        li.innerHTML = '';
        li.appendChild(document.createTextNode(t.slice(0, idx)));
        const b = document.createElement('strong');
        b.textContent = t.slice(idx, idx + input.value.length);
        li.appendChild(b);
        li.appendChild(document.createTextNode(t.slice(idx + input.value.length)));
      } else {
        li.textContent = t;
      }
      if (i === active) {
        li.setAttribute('aria-selected', 'true');
        li.classList.add('active');
      }
      li.addEventListener('mousedown', (ev) => {
        ev.preventDefault();
        select(item);
      });
      list.appendChild(li);
    });
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  function select(item) {
    input.value = getText(item);
    close();
    onSelect(item);
  }

  function close() {
    open = false;
    active = -1;
    render();
  }

  input.addEventListener('input', () => {
    open = true;
    active = -1;
    render();
  });
  input.addEventListener('focus', () => {
    open = true;
    render();
  });
  input.addEventListener('blur', () => {
    setTimeout(close, 120);
  });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (!open) {
        open = true;
        active = -1;
        render();
        return;
      }
      const n = Math.min(current.length, 8);
      if (n === 0) return;
      active = ev.key === 'ArrowDown' ? (active + 1) % n : (active - 1 + n) % n;
      input.setAttribute('aria-activedescendant', `${list.id}-opt-${active}`);
      render();
    } else if (ev.key === 'Enter') {
      if (open && active >= 0 && current[active]) {
        ev.preventDefault();
        select(current[active]);
      }
    } else if (ev.key === 'Escape') {
      close();
    }
  });

  return { close, refresh: render };
}

// Transforme un <select> existant en combobox avec autocomplétion progressive.
// Le <select> reste dans le DOM (caché) et sa value est synchronisée à chaque
// sélection (événement 'change' émis) : tout le code existant qui lit/écrit
// select.value continue de fonctionner, y compris les réinitialisations
// programmatiques et le re-remplissage des options.
export function enhanceSelect(select, { placeholder = '' } = {}) {
  if (!select || select.dataset.enhanced === '1') return null;
  select.dataset.enhanced = '1';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = select.className;
  input.placeholder = placeholder;
  select.parentNode.insertBefore(input, select);
  select.hidden = true;

  const optionsActuelles = () =>
    [...select.options].map((o) => ({ value: o.value, label: o.textContent }));
  const labelCourant = () => select.options[select.selectedIndex]?.textContent ?? '';
  const majInput = () => { input.value = labelCourant(); };

  const ac = createAutocomplete({
    input,
    getItems: optionsActuelles,
    getText: (o) => o.label,
    onSelect: (o) => {
      select.value = o.value;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    },
  });

  // Intercepte aussi les select.value = ... programmatiques (ex. autoSelectExercice).
  const proto = Object.getPrototypeOf(select);
  const desc = Object.getOwnPropertyDescriptor(proto, 'value');
  Object.defineProperty(select, 'value', {
    configurable: true,
    get: () => desc.get.call(select),
    set: (v) => { desc.set.call(select, v); majInput(); },
  });

  // Re-remplissage des options (ex. renderExerciceSelect) -> libellé à jour.
  new MutationObserver(majInput).observe(select, { childList: true });

  // Si le texte saisi ne correspond à aucune option, on revient à la valeur du select.
  input.addEventListener('blur', () => {
    setTimeout(() => {
      const q = normalizeText(input.value);
      if (!optionsActuelles().some((o) => normalizeText(o.label) === q)) majInput();
    }, 150);
  });

  majInput();
  return { input, select, close: ac.close, refresh: ac.refresh };
}
