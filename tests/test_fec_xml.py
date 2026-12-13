"""Tests du format : import FEC en XML (XSD officiels impots.gouv.fr) et
interopérabilité de dédoublonnage entre les variantes texte et XML."""

import io

from app.fec import parse_fec

FEC_XML = """<?xml version="1.0" encoding="UTF-8"?>
<comptabilite>
  <exercice>
    <DateCloture>2024-12-31</DateCloture>
    <journal>
      <JournalCode>VTE</JournalCode>
      <JournalLib>Ventes</JournalLib>
      <ecriture>
        <EcritureNum>2</EcritureNum>
        <EcritureDate>2024-03-15</EcritureDate>
        <EcritureLib>Vente FA-2024-001</EcritureLib>
        <PieceRef>FA-2024-001</PieceRef>
        <PieceDate>2024-03-15</PieceDate>
        <ValidDate>2024-03-16</ValidDate>
        <ligne>
          <CompteNum>707000</CompteNum>
          <CompteLib>Ventes de marchandises</CompteLib>
          <Credit>1200.00</Credit>
        </ligne>
        <ligne>
          <CompteNum>411000</CompteNum>
          <CompteLib>Clients</CompteLib>
          <CompteAuxNum>CLI001</CompteAuxNum>
          <CompteAuxLib>Dupont SARL</CompteAuxLib>
          <Debit>1200.00</Debit>
        </ligne>
      </ecriture>
    </journal>
  </exercice>
</comptabilite>
""".encode("utf-8")

# Variante Montant + Sens : D/+1 = débit, C/-1 = crédit (BOFiP BOI-CF-IOR-60-40-20).
FEC_XML_SENS = """<?xml version="1.0" encoding="UTF-8"?>
<comptabilite>
  <exercice>
    <DateCloture>2024-12-31</DateCloture>
    <journal>
      <JournalCode>OD</JournalCode>
      <JournalLib>Opérations diverses</JournalLib>
      <ecriture>
        <EcritureNum>9</EcritureNum>
        <EcritureDate>2024-05-10</EcritureDate>
        <EcritureLib>Écriture au montant signé</EcritureLib>
        <PieceRef>OD-9</PieceRef>
        <PieceDate>2024-05-10</PieceDate>
        <ValidDate>2024-05-11</ValidDate>
        <ligne>
          <CompteNum>411000</CompteNum>
          <CompteLib>Clients</CompteLib>
          <Montant>1440.00</Montant>
          <Sens>D</Sens>
        </ligne>
        <ligne>
          <CompteNum>707000</CompteNum>
          <CompteLib>Ventes</CompteLib>
          <Montant>1200.00</Montant>
          <Sens>C</Sens>
        </ligne>
        <ligne>
          <CompteNum>445710</CompteNum>
          <CompteLib>TVA collectée</CompteLib>
          <Montant>240.00</Montant>
          <Sens>-1</Sens>
        </ligne>
      </ecriture>
    </journal>
  </exercice>
</comptabilite>
""".encode("utf-8")

# Équivalent XML de la 1re ligne du FEC texte de test_fec.py (même écriture).
FEC_XML_EQUIV = """<?xml version="1.0" encoding="UTF-8"?>
<comptabilite>
  <exercice>
    <DateCloture>2025-12-31</DateCloture>
    <journal>
      <JournalCode>VTE</JournalCode>
      <JournalLib>Ventes</JournalLib>
      <ecriture>
        <EcritureNum>1</EcritureNum>
        <EcritureDate>2025-01-15</EcritureDate>
        <EcritureLib>Vente janvier</EcritureLib>
        <PieceRef>FA-001</PieceRef>
        <PieceDate>2025-01-15</PieceDate>
        <ValidDate>2025-01-16</ValidDate>
        <ligne>
          <CompteNum>707</CompteNum>
          <CompteLib>Ventes de marchandises</CompteLib>
          <Debit>1200.00</Debit>
        </ligne>
      </ecriture>
    </journal>
  </exercice>
</comptabilite>
""".encode("utf-8")

FEC_TXT_EQUIV = (
    "JournalCode|JournalLib|EcritureNum|EcritureDate|CompteNum|CompteLib|CompAuxNum|CompAuxLib|PieceRef|PieceDate|EcritureLib|Debit|Credit|EcritureLet|DateLet|ValidDate|Montantdevise|Idevise\n"
    "VTE|Ventes|1|20250115|707|Ventes de marchandises|||FA-001|20250115|Vente janvier|1200,00|0,00||20250116||\n"
).encode("utf-8")


def _upload(client, content, filename):
    return client.post(
        "/api/fec/import",
        data={"file": (io.BytesIO(content), filename)},
        content_type="multipart/form-data",
    )


def test_parse_fec_detects_xml_and_flat():
    rows_xml, err_xml = parse_fec(FEC_XML)
    assert err_xml is None
    assert len(rows_xml) == 2
    assert rows_xml[0]["JournalCode"] == "VTE"
    assert rows_xml[0]["CompteNum"] == "707000"
    assert rows_xml[1]["CompAuxNum"] == "CLI001"  # alias CompteAuxNum accepté
    rows_txt, err_txt = parse_fec(FEC_TXT_EQUIV)
    assert err_txt is None
    assert len(rows_txt) == 1


def test_fec_xml_import_via_api(auth_client):
    res = _upload(auth_client, FEC_XML, "123456789FEC20241231.xml")
    body = res.get_json()
    assert body["ok"]
    assert body["result"]["lignes"] == 2
    assert body["result"]["inserees"] == 2
    assert body["result"]["erreurs"] == []
    ecritures = body["data"]["ecritures"]
    assert len(ecritures) == 2
    credit = next(e for e in ecritures if e["credit"] == 1200.0)
    assert credit["date"] == "2024-03-15"  # AAAA-MM-JJ accepté en XML
    assert credit["ecriture_num"] == "2"
    assert credit["piece_ref"] == "FA-2024-001"
    assert {c["numero"] for c in body["data"]["comptes"]} == {"707000", "411000"}


def test_fec_xml_montant_sens_mapping(auth_client):
    res = _upload(auth_client, FEC_XML_SENS, "123456789FEC20241231_sens.xml")
    body = res.get_json()
    assert body["ok"]
    assert body["result"]["inserees"] == 3
    by_compte = {e["compte_id"]: e for e in body["data"]["ecritures"]}
    comptes = {c["id"]: c["numero"] for c in body["data"]["comptes"]}
    e_411 = next(e for e in body["data"]["ecritures"] if comptes[e["compte_id"]] == "411000")
    e_707 = next(e for e in body["data"]["ecritures"] if comptes[e["compte_id"]] == "707000")
    e_445 = next(e for e in body["data"]["ecritures"] if comptes[e["compte_id"]] == "445710")
    assert (e_411["debit"], e_411["credit"]) == (1440.0, 0.0)  # Sens D
    assert (e_707["debit"], e_707["credit"]) == (0.0, 1200.0)  # Sens C
    assert (e_445["debit"], e_445["credit"]) == (0.0, 240.0)  # Sens -1 = crédit


def test_fec_dedup_shared_between_flat_and_xml(auth_client):
    first = _upload(auth_client, FEC_TXT_EQUIV, "123456789FEC20250630.txt")
    assert first.get_json()["result"]["inserees"] == 1
    second = _upload(auth_client, FEC_XML_EQUIV, "123456789FEC20250630.xml")
    body = second.get_json()
    assert body["ok"]
    assert body["result"]["inserees"] == 0
    assert body["result"]["doublons"] == 1
    assert len(body["data"]["ecritures"]) == 1


def test_fec_xml_invalid(auth_client):
    res = _upload(auth_client, b"<comptabilite><oops>", "bad.xml")
    assert res.status_code == 400
    assert "XML invalide" in res.get_json()["error"]


def test_fec_xml_wrong_root(auth_client):
    res = _upload(auth_client, b"<?xml version='1.0'?><autre/>", "bad.xml")
    assert res.status_code == 400
    assert "comptabilite" in res.get_json()["error"]


def test_fec_xml_ligne_without_amount(auth_client):
    xml = (
        b"<comptabilite><exercice><journal><JournalCode>VTE</JournalCode>"
        b"<JournalLib>Ventes</JournalLib><ecriture><EcritureNum>1</EcritureNum>"
        b"<EcritureDate>2025-01-15</EcritureDate><EcritureLib>X</EcritureLib>"
        b"<PieceRef>P</PieceRef><PieceDate>2025-01-15</PieceDate><ValidDate>2025-01-16</ValidDate>"
        b"<ligne><CompteNum>707</CompteNum><CompteLib>Ventes</CompteLib></ligne>"
        b"</ecriture></journal></exercice></comptabilite>"
    )
    res = _upload(auth_client, xml, "bad.xml")
    assert res.status_code == 400
    assert "Debit/Credit" in res.get_json()["error"]


def test_fec_xml_bad_sens(auth_client):
    xml = FEC_XML_SENS.replace(b"<Sens>D</Sens>", b"<Sens>X</Sens>")
    res = _upload(auth_client, xml, "bad.xml")
    assert res.status_code == 400
    assert "Sens invalide" in res.get_json()["error"]
