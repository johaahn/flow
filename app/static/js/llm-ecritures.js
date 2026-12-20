// EF-53 : génération d'écritures par LLM pur, côté client, via l'API LLM directe.
// genererEcritures(pièce) -> {actions: [...]} -> creerProposition (store actions_proposees).
// L'historique (FEC filtré date >= date de la pièce) est fourni PAR LE HARNESS,
// jamais filtré par le LLM. Sans apprentissage : historique = null.

import { creerProposition } from './propositions.js';
import { buildSystemPrompt } from './llm-skills.js';

const MISTRAL_CHAT_URL = 'https://api.mistral.ai/v1/chat/completions';

export function parseReponseLlm(raw) {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1) throw new Error("Réponse LLM non parsable (pas d'objet JSON)");
  const obj = JSON.parse(raw.slice(start, end + 1));
  if (!Array.isArray(obj.actions)) throw new Error("Réponse LLM sans champ 'actions'");
  return obj;
}

// Appel API LLM (Mistral) avec image + texte OCR + historique optionnel.
export async function appelerLlm({
  apiKey, model = 'pixtral-large-latest', systemPrompt, texteOcr = '', imageB64 = null, historiqueFec = null,
  fetchImpl = fetch,
}) {
  const content = [{ type: 'text', text: systemPrompt + '\n' + (texteOcr ? `--- TEXTE OCR ---\n${texteOcr}\n--- FIN ---\n` : '') }];
  if (historiqueFec) content.push({ type: 'text', text: `--- HISTORIQUE (écritures du FEC, dates >= date de la pièce) ---\n${historiqueFec}\n--- FIN HISTORIQUE ---` });
  if (imageB64) content.push({ type: 'image_url', image_url: { url: `data:image/png;base64,${imageB64}` } });
  const res = await fetchImpl(MISTRAL_CHAT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content }],
      temperature: 0,
      response_format: { type: 'json_object' },
    }),
  });
  if (!res.ok) throw new Error(`API LLM : HTTP ${res.status}`);
  const body = await res.json();
  return body.choices[0].message.content || '';
}

// Fonction cible : pièce -> proposition d'actions (validée ensuite par l'expert).
export async function genererEcritures({
  nom, imageB64 = null, texteOcr = '', typeDoc = '', apiKey,
  historiqueFec = null, session_id = null, groupe_id = null, document_id = null, piece_hash = null,
  fetchImpl = fetch, model,
}) {
  if (!apiKey) throw new Error("Clé API LLM requise (paramètre apiKey ou window.FLOW_LLM_API_KEY)");
  const key = apiKey || (typeof window !== 'undefined' ? window.FLOW_LLM_API_KEY : null);
  const systemPrompt = buildSystemPrompt({ type_document: typeDoc, avecHistorique: !!historiqueFec });
  const raw = await appelerLlm({
    apiKey: key, model, systemPrompt, texteOcr, imageB64,
    historiqueFec, fetchImpl,
  });
  const rep = parseReponseLlm(raw);
  const proposition = await creerProposition({
    session_id: session_id || `llm:${nom}`,
    groupe_id: groupe_id || `llm:${piece_hash || nom}`,
    document_id, type_document: typeDoc,
    actions: rep.actions,
    piece_hash,
    source: `llm:${nom}`,
  });
  return { date_retenue: rep.date_retenue || '', actions: rep.actions, proposition };
}
