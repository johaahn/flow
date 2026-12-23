// PKCS#12 (PFX) via node-forge vendored (app/static/js/vendor/forge.min.js, MIT).
// Import : extrait la clé privée RSA (PKCS#8 DER) + le certificat X.509 (DER) d'un
// bundle .p12 protégé par passphrase. Export : génère un .p12 téléchargeable.
// forge 1.3 ne gère que RSA en PKCS#12 → les certificats utilisateurs sont RSA-2048.

const KEY_BAG = '1.2.840.113549.1.12.10.1.2';
const CERT_BAG = '1.2.840.113549.1.12.10.1.3';

function forgeLib() {
  const f = globalThis.forge;
  if (!f || !f.pkcs12) throw new Error('forge non chargé (vendor/forge.min.js requis)');
  return f;
}

function forgeBags(p12) {
  let key = null;
  let cert = null;
  for (const sc of p12.safeContents) {
    for (const b of sc.safeBags) {
      if (b.type === KEY_BAG && b.key) key = b.key;
      if (b.type === CERT_BAG && b.cert) cert = b.cert;
    }
  }
  return { key, cert };
}

export async function importPkcs12(arrayBuffer, passphrase) {
  const f = forgeLib();
  const asn1 = f.asn1.fromDer(f.util.createBuffer(new Uint8Array(arrayBuffer), 'binary'));
  const p12 = f.pkcs12.pkcs12FromAsn1(asn1, passphrase);
  const { key, cert } = forgeBags(p12);
  if (!key) throw new Error('Aucune clé privée RSA trouvée dans le PKCS#12');
  const pkcs8Der = f.asn1.toDer(f.pki.wrapRsaPrivateKey(f.pki.privateKeyToAsn1(key))).getBytes();
  const pkcs8 = Uint8Array.from(pkcs8Der, (c) => c.charCodeAt(0)).buffer;
  let certDer = null;
  let serial = '';
  let cn = '';
  if (cert) {
    certDer = Uint8Array.from(f.asn1.toDer(f.pki.certificateToAsn1(cert)).getBytes(), (c) => c.charCodeAt(0)).buffer;
    serial = cert.serialNumber;
    const cnField = cert.subject.getField('CN');
    cn = cnField ? cnField.value : '';
  }
  return { pkcs8, certDer, serial, cn };
}

export async function exportPkcs12(pkcs8Der, certDer, passphrase) {
  const f = forgeLib();
  const key = f.pki.privateKeyFromAsn1(f.asn1.fromDer(f.util.createBuffer(
    Uint8Array.from(pkcs8Der, (b) => String.fromCharCode(b)).join(''), 'binary',
  )));
  let cert = null;
  if (certDer) {
    cert = f.pki.certificateFromAsn1(f.asn1.fromDer(f.util.createBuffer(
      Uint8Array.from(certDer, (b) => String.fromCharCode(b)).join(''), 'binary',
    )));
  }
  const p12Asn1 = f.pkcs12.toPkcs12Asn1(key, cert ? [cert] : [], passphrase);
  const der = f.asn1.toDer(p12Asn1).getBytes();
  return Uint8Array.from(der, (c) => c.charCodeAt(0)).buffer;
}
