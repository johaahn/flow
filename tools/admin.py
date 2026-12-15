#!/usr/bin/env python3
"""Administration locale du serveur Flow (à exécuter SUR le serveur, en local).

Gestion des cabinets et de leurs clients — jamais exposée en HTTP :
  python tools/admin.py --data-dir data cabinets list
  python tools/admin.py cabinets create "Cabinet Dupont"     -> id + token_cabinet
  python tools/admin.py clients list --cabinet 1
  python tools/admin.py clients create --cabinet 1 --societe "Client A" --siren 123456789
                                                             -> id + token_client
  python tools/admin.py clients update 2 --societe "Client A2"
  python tools/admin.py clients regen-token 2               -> nouveau token_client
  python tools/admin.py users list
  python tools/admin.py users create compta@x.co --role comptable --cabinet 1 -> token
  python tools/admin.py users regen-token compta@x.co        -> nouveau token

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

    cabs = _group("cabinets", "gestion des cabinets")
    cabs.add_parser("list", help="liste les cabinets").set_defaults(fn=lambda a: _cabinets_list(a))
    p = cabs.add_parser("create", help="crée un cabinet")
    p.add_argument("nom")
    p.set_defaults(fn=lambda a: _cabinets_create(a))

    clis = _group("clients", "gestion des clients d'un cabinet")
    p = clis.add_parser("list", help="liste les clients (d'un cabinet)")
    p.add_argument("--cabinet", type=int, default=None)
    p.set_defaults(fn=lambda a: _clients_list(a))
    p = clis.add_parser("create", help="crée un client dans un cabinet")
    p.add_argument("--cabinet", type=int, required=True)
    p.add_argument("--societe", default="")
    p.add_argument("--siren", default="")
    p.add_argument("--type-societe", default="")
    p.set_defaults(fn=lambda a: _clients_create(a))
    p = clis.add_parser("update", help="modifie les infos légales d'un client")
    p.add_argument("client_id", type=int)
    p.add_argument("--societe", default=None)
    p.add_argument("--siren", default=None)
    p.add_argument("--type-societe", default=None)
    p.set_defaults(fn=lambda a: _clients_update(a))
    p = clis.add_parser("regen-token", help="régénère le token_client (révoque l'ancien)")
    p.add_argument("client_id", type=int)
    p.set_defaults(fn=lambda a: _clients_regen(a))

    usrs = _group("users", "gestion des utilisateurs")
    usrs.add_parser("list", help="liste les utilisateurs").set_defaults(fn=lambda a: _users_list(a))
    p = usrs.add_parser("create", help="crée un utilisateur (token = mot de passe)")
    p.add_argument("username")
    p.add_argument("--role", default="comptable", choices=auth.ROLES)
    p.add_argument("--cabinet", type=int, default=None)
    p.set_defaults(fn=lambda a: _users_create(a))
    p = usrs.add_parser("regen-token", help="régénère le token utilisateur")
    p.add_argument("username")
    p.set_defaults(fn=lambda a: _users_regen(a))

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


def _clients_list(a) -> int:
    for c in auth.list_clients(_data_dir(a), a.cabinet):
        print(f"#{c['id']}  cabinet={c['cabinet_id']}  {c['societe']}  SIREN={c['siren']}  type={c['type_societe'] or '-'}")
    return 0


def _clients_create(a) -> int:
    ok, err, cid, token = auth.create_client(
        _data_dir(a), a.cabinet, societe=a.societe, siren=a.siren, type_societe=a.type_societe
    )
    if not ok:
        print(f"ERREUR: {err}", file=sys.stderr)
        return 1
    print(f"client #{cid} créé dans le cabinet #{a.cabinet} : {a.societe}")
    print(f"token_client (mot de passe de la base, une seule fois) : {token}")
    return 0


def _clients_update(a) -> int:
    err = auth.update_client(_data_dir(a), a.client_id, societe=a.societe, siren=a.siren,
                             type_societe=a.type_societe)
    if err:
        print(f"ERREUR: {err}", file=sys.stderr)
        return 1
    print(f"client #{a.client_id} mis à jour")
    return 0


def _clients_regen(a) -> int:
    ok, err, token = auth.regenerate_client_token(_data_dir(a), a.client_id)
    if not ok:
        print(f"ERREUR: {err}", file=sys.stderr)
        return 1
    print(f"nouveau token_client pour le client #{a.client_id} (l'ancien est révoqué) : {token}")
    return 0


def _users_list(a) -> int:
    for u in auth.list_users(_data_dir(a)):
        print(f"{u['username']}  rôle={u['role']}  cabinet={u['cabinet_id']}")
    return 0


def _users_create(a) -> int:
    import getpass
    password = getpass.getpass("mot de passe (min 8 caractères) : ")
    ok, err, token = auth.register_user(_data_dir(a), a.username, password, role=a.role,
                                         cabinet_id=a.cabinet)
    if not ok:
        print(f"ERREUR: {err}", file=sys.stderr)
        return 1
    print(f"utilisateur {a.username} créé (rôle={a.role}, cabinet={a.cabinet})")
    print(f"token (mot de passe, une seule fois) : {token}")
    return 0


def _users_regen(a) -> int:
    ok, err, token = auth.regenerate_token(_data_dir(a), a.username)
    if not ok:
        print(f"ERREUR: {err}", file=sys.stderr)
        return 1
    print(f"nouveau token pour {a.username} (l'ancien est révoqué) : {token}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
