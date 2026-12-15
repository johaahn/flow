#!/usr/bin/env python3
"""Administration locale du serveur Flow (à exécuter SUR le serveur, en local).

UNIQUEMENT la gestion des cabinets (jamais exposée en HTTP) :
  python tools/admin.py cabinets list
  python tools/admin.py cabinets create "Cabinet Dupont"   -> id + token_cabinet
  python tools/admin.py cabinets regen-token 1              -> nouveau token_cabinet
  python tools/admin.py cabinets delete 1                   (si vide)
  python tools/admin.py admin create admin@dupont.co --cabinet 1   -> token du user admin

La gestion des CLIENTS et des UTILISATEURS se fait côté client, depuis l'IHM
(endpoints /api scopés au cabinet de l'appelant).
Les tokens sont affichés UNE SEULE FOIS (à remettre au destinataire).
"""

import argparse
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app import auth  # noqa: E402


def _data_dir(args) -> str:
    return args.data_dir or os.environ.get("FLOW_DATA_DIR") or os.path.join(
        os.path.dirname(__file__), "..", "data"
    )


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(prog="admin", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data-dir", default=None, help="DATA_DIR du serveur (défaut: FLOW_DATA_DIR ou ./data)")
    sub = ap.add_subparsers(dest="cmd", required=True)

    def _group(name, help_text):
        g = sub.add_parser(name, help=help_text)
        return g.add_subparsers(dest="sub", required=True)

    cabs = _group("cabinets", "gestion des cabinets (serveur local uniquement)")
    cabs.add_parser("list", help="liste les cabinets").set_defaults(fn=lambda a: _cabinets_list(a))
    p = cabs.add_parser("create", help="crée un cabinet")
    p.add_argument("nom")
    p.set_defaults(fn=lambda a: _cabinets_create(a))
    p = cabs.add_parser("regen-token", help="régénère le token_cabinet (révoque l'ancien)")
    p.add_argument("cabinet_id", type=int)
    p.set_defaults(fn=lambda a: _cabinets_regen(a))
    p = cabs.add_parser("delete", help="supprime un cabinet VIDE")
    p.add_argument("cabinet_id", type=int)
    p.set_defaults(fn=lambda a: _cabinets_delete(a))

    adm = _group("admin", "crée l'utilisateur administrateur d'un cabinet")
    p = adm.add_parser("create", help="crée le user admin d'un cabinet (token = mot de passe)")
    p.add_argument("username")
    p.add_argument("--cabinet", type=int, required=True)
    p.set_defaults(fn=lambda a: _admin_create(a))

    args = ap.parse_args(argv)
    return args.fn(args)


def _cabinets_list(a) -> int:
    for c in auth.list_cabinets(_data_dir(a)):
        print(f"#{c['id']}  {c['nom']}  ({c['nb_users']} utilisateur(s), {c['nb_clients']} client(s))  créé le {c['created_at']}")
    return 0


def _cabinets_create(a) -> int:
    ok, err, cid, token = auth.create_cabinet(_data_dir(a), a.nom)
    if not ok:
        print(f"ERREUR: {err}", file=sys.stderr)
        return 1
    print(f"cabinet #{cid} créé : {a.nom}")
    print(f"token_cabinet (à remettre aux utilisateurs du cabinet, une seule fois) : {token}")
    return 0


def _cabinets_regen(a) -> int:
    ok, err, token = auth.regenerate_cabinet_token(_data_dir(a), a.cabinet_id)
    if not ok:
        print(f"ERREUR: {err}", file=sys.stderr)
        return 1
    print(f"nouveau token_cabinet pour le cabinet #{a.cabinet_id} (l'ancien est révoqué) : {token}")
    return 0


def _cabinets_delete(a) -> int:
    err = auth.delete_cabinet(_data_dir(a), a.cabinet_id)
    if err:
        print(f"ERREUR: {err}", file=sys.stderr)
        return 1
    print(f"cabinet #{a.cabinet_id} supprimé")
    return 0


def _admin_create(a) -> int:
    import getpass
    password = getpass.getpass("mot de passe (min 8 caractères) : ")
    ok, err, token = auth.register_user(_data_dir(a), a.username, password,
                                         role="administrateur", cabinet_id=a.cabinet)
    if not ok:
        print(f"ERREUR: {err}", file=sys.stderr)
        return 1
    print(f"admin {a.username} créé pour le cabinet #{a.cabinet}")
    print(f"token (mot de passe, une seule fois) : {token}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
