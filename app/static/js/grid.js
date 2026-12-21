// EF-9 : grille (tableau) éditable avec navigation clavier rapide.
// - clic sur une cellule -> édition
// - Entrée : valide et descend d'une ligne (même colonne)
// - Tab / Maj+Tab : cellule suivante / précédente
// - Échap : annule l'édition
// - Flèches : déplacent la cellule active hors édition

import { createAutocomplete } from './autocomplete.js';
import { asWork, beginWork, endWork } from './mergeplan.js';

function makeEditor(col, row) {
  if (col.type === 'select') {
    const sel = document.createElement('select');
    for (const opt of col.options(row)) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      if (String(opt.value) === String(row[col.key])) o.selected = true;
      sel.appendChild(o);
    }
    return sel;
  }
  if (col.type === 'autocomplete') {
    const input = document.createElement('input');
    input.type = 'text';
    const items = col.items(row);
    const getText = col.getText;
    input.value = col.format ? col.format(row[col.key], row) : (row[col.key] ?? '');
    const ac = createAutocomplete({
      input,
      getItems: () => items,
      getText,
      onSelect: () => {},
    });
    input.dataset.autocomplete = '1';
    input._ac = ac;
    input._parse = (raw) => {
      const found = items.find((it) => getText(it) === raw);
      return found ? (found.value ?? found.id ?? raw) : raw;
    };
    return input;
  }
  const input = document.createElement('input');
  input.type = col.type === 'number' ? 'number' : col.type === 'date' ? 'date' : 'text';
  if (col.type === 'number') {
    input.step = '0.01';
    input.min = '0';
  }
  // éditeur number/date : valeur brute (le format d'affichage fr-FR n'est pas un input valide)
  input.value = (col.type === 'number' || col.type === 'date')
    ? (row[col.key] ?? '')
    : (col.format ? col.format(row[col.key], row) : (row[col.key] ?? ''));
  return input;
}

function readEditor(col, editor, row) {
  const raw = editor.value;
  if (col.type === 'number') {
    const v = Number(raw);
    if (raw !== '' && Number.isNaN(v)) throw new Error('nombre invalide');
    return col.parse ? col.parse(v, row) : v;
  }
  if (col.type === 'autocomplete' && editor._parse) return editor._parse(raw);
  return col.parse ? col.parse(raw, row) : raw;
}

export function renderEditableGrid(tbody, columns, rows, opts = {}) {
  const focus = { row: 0, col: 0 };
  let editing = null;

  function cellText(col, row) {
    return col.format ? col.format(row[col.key], row) : (row[col.key] ?? '');
  }

  function commit() {
    if (!editing) return true;
    const { tr, col, editor, row } = editing;
    try {
      const value = readEditor(col, editor, row);
      if (col.validate) {
        const err = col.validate(value, row);
        if (err) throw new Error(err);
      }
      editing = null;
      endWork(); // EF-47 : fin de l'édition de cellule
      // EF-47 : toute modification/suppression de ligne est un « travail en cours »
      opts.onCommit && asWork(() => opts.onCommit(row, col.key, value));
      return true;
    } catch (e) {
      editor.classList.add('cell-error');
      editor.title = e.message;
      return false;
    }
  }

  function cancel() {
    if (editing) endWork(); // EF-47 : annulation = fin d'édition
    editing = null;
    render();
  }

  function startEdit(r, c) {
    if (editing && !commit()) return;
    const tr = tbody.children[r];
    if (!tr) return;
    const td = tr.children[c];
    const col = columns[c];
    const row = rows[r];
    if (!col.editable) return;
    const editor = makeEditor(col, row);
    td.innerHTML = '';
    td.appendChild(editor);
    td.classList.add('editing');
    editing = { tr, col, editor, row };
    beginWork(); // EF-47 : édition de cellule en cours = travail en cours
    focus.row = r;
    focus.col = c;
    editor.focus();
    if (editor.select) editor.select();
  }

  function move(dr, dc) {
    if (editing && !commit()) return;
    focus.row = Math.max(0, Math.min(rows.length - 1, focus.row + dr));
    focus.col = Math.max(0, Math.min(columns.length - 1, focus.col + dc));
    highlight();
  }

  function highlight() {
    [...tbody.children].forEach((tr, r) => {
      [...tr.children].forEach((td, c) => {
        td.classList.toggle('cell-focus', r === focus.row && c === focus.col && !editing);
      });
    });
  }

  function render() {
    tbody.innerHTML = '';
    if (rows.length === 0) {
      const tr = document.createElement('tr');
      tr.className = 'empty-row';
      const td = document.createElement('td');
      td.colSpan = columns.length;
      td.textContent = opts.emptyLabel || 'Aucun élément à afficher.';
      tr.appendChild(td);
      tbody.appendChild(tr);
      return;
    }
    rows.forEach((row, r) => {
      const tr = document.createElement('tr');
      if (row.rowClass) tr.className = row.rowClass;
      // EF-67 : clic sur la ligne (hors éléments interactifs) = sélection -> PJ
      tr.addEventListener('click', (ev) => {
        if (ev.target.closest('button, a, input, select, textarea')) return;
        opts.onRowClick && opts.onRowClick(row);
      });
      columns.forEach((col, c) => {
        const td = document.createElement('td');
        if (col.type === 'delete') {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = 'Supprimer';
          btn.addEventListener('click', () => {
            if (opts.confirmDelete && !window.confirm(opts.confirmDelete(row))) return;
            opts.onDelete && asWork(() => opts.onDelete(row));
          });
          td.appendChild(btn);
        } else if (col.type === 'action') {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.textContent = col.actionLabel || 'Valider';
          btn.addEventListener('click', () => opts.onAction && asWork(() => opts.onAction(row, col.key)));
          td.appendChild(btn);
        } else if (col.type === 'link') {
          const a = document.createElement('a');
          a.href = col.href(row);
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
          a.textContent = col.linkLabel || 'Ouvrir';
          td.appendChild(a);
        } else {
          td.textContent = cellText(col, row);
          td.dataset.col = col.key;
          if (col.editable) {
            td.classList.add('editable');
            td.addEventListener('click', () => startEdit(r, c));
          }
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    highlight();
  }

  tbody.addEventListener('keydown', (ev) => {
    if (editing) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        if (commit()) {
          render();
          if (focus.row + 1 < rows.length) startEdit(focus.row + 1, focus.col);
        }
      } else if (ev.key === 'Tab') {
        ev.preventDefault();
        if (commit()) {
          render();
          const nc = focus.col + (ev.shiftKey ? -1 : 1);
          if (nc >= 0 && nc < columns.length) startEdit(focus.row, nc);
        }
      } else if (ev.key === 'Escape') {
        ev.preventDefault();
        cancel();
      }
      return;
    }
    if (ev.key === 'Enter') {
      ev.preventDefault();
      startEdit(focus.row, focus.col);
    } else if (ev.key === 'Tab') {
      ev.preventDefault();
      move(0, ev.shiftKey ? -1 : 1);
    } else if (ev.key === 'ArrowDown') { ev.preventDefault(); move(1, 0); } else if (ev.key === 'ArrowUp') { ev.preventDefault(); move(-1, 0); } else if (ev.key === 'ArrowRight') { ev.preventDefault(); move(0, 1); } else if (ev.key === 'ArrowLeft') { ev.preventDefault(); move(0, -1); }
  });

  render();
  return { refresh: render, focusCell: (r, c) => { focus.row = r; focus.col = c; highlight(); } };
}
