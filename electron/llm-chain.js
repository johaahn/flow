// Chaîne LLM externe (style LangChain) pour la proposition de compte à la demande.
//
// Le LLM externe (API chat completions compatible OpenAI : Mistral, etc.) pilote
// la chaîne en tool-calling ; les outils exposés sont ceux du serveur MCP local
// (electron/mcp-server.js, boucle 127.0.0.1 uniquement) : proposer_compte, list_comptes…
//
// Mode mock (FLOW_LLM_MOCK=1 ou createMockLlm()) : LLM scripté qui enchaîne
// tools/call proposer_compte puis réponse finale JSON — permet de tester toute la
// chaîne (IPC -> chaîne -> MCP local -> store -> réponse) sans réseau.

const SYSTEM_PROMPT = [
  'Tu es l\'assistant comptable de l\'application Flow.',
  'On te donne une ligne de relevé/facture (libellé, montant, date).',
  'Appelle l\'outil proposer_compte avec le libellé, éventuellement list_comptes pour',
  'connaître le plan comptable, puis réponds UNIQUEMENT en JSON :',
  '{"compte_id": <id du compte ou null>, "confiance": <0..1>, "raisonnement": "..."}',
].join(' ');

function userMessage(payload) {
  return `Ligne à traiter : ${JSON.stringify({
    libelle: payload.libelle || '',
    montant: payload.montant ?? null,
    date: payload.date || '',
  })}`;
}

// --- LLM HTTP externe (endpoint compatible OpenAI chat completions) ---
export function createHttpLlm({ apiUrl, apiKey, model, fetchImpl = globalThis.fetch, timeoutMs = 60000 }) {
  if (!apiUrl || !model) throw new Error('createHttpLlm: apiUrl et model requis');
  return async (messages, tools) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetchImpl(`${apiUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({ model, messages, tools, tool_choice: 'auto' }),
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error(`LLM HTTP ${resp.status}: ${await resp.text()}`);
      const body = await resp.json();
      const msg = body?.choices?.[0]?.message || {};
      return {
        role: 'assistant',
        content: msg.content || '',
        tool_calls: (msg.tool_calls || []).map((tc) => ({
          id: tc.id,
          name: tc.function?.name,
          arguments: typeof tc.function?.arguments === 'string'
            ? JSON.parse(tc.function.arguments)
            : (tc.function?.arguments || {}),
        })),
      };
    } finally {
      clearTimeout(timer);
    }
  };
}

// --- LLM mock : rejoue une chaîne réaliste (tool_call proposer_compte puis JSON final) ---
export function createMockLlm() {
  return async (messages) => {
    const aDejaAppele = messages.some((m) => m.role === 'tool');
    if (!aDejaAppele) {
      const user = [...messages].reverse().find((m) => m.role === 'user');
      let label = '';
      try {
        const m = /\{.*\}/s.exec(user?.content || '');
        label = m ? JSON.parse(m[0]).libelle || '' : String(user?.content || '');
      } catch { label = String(user?.content || ''); }
      return {
        role: 'assistant',
        content: '',
        tool_calls: [{ id: 'call_1', name: 'proposer_compte', arguments: { role: 'comptable', label } }],
      };
    }
    const dernierTool = [...messages].reverse().find((m) => m.role === 'tool');
    let resultat = {};
    try { resultat = JSON.parse(dernierTool?.content || '{}'); } catch { resultat = {}; }
    return {
      role: 'assistant',
      content: JSON.stringify({
        compte_id: resultat.compte_id ?? null,
        confiance: resultat.confiance ?? 0,
        raisonnement: `[mock] match=${resultat.match || 'aucun'} pour le libellé demandé`,
      }),
    };
  };
}

// --- Chaîne de proposition : boucle tool-calling sur le MCP local ---
export function createPropositionChain({ llm, callMcp, maxSteps = 8 }) {
  async function run({ libelle, montant = null, date = '', role = 'comptable' }) {
    const toolsResp = await callMcp('tools/list', {});
    const tools = (toolsResp?.tools || []).map(({ name, description, inputSchema }) => ({
      type: 'function',
      function: { name, description, parameters: inputSchema },
    }));
    const messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: userMessage({ libelle, montant, date }) },
    ];
    for (let step = 0; step < maxSteps; step++) {
      const msg = await llm(messages, tools);
      messages.push({ role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls });
      if (msg.tool_calls && msg.tool_calls.length) {
        for (const tc of msg.tool_calls) {
          const resp = await callMcp('tools/call', { name: tc.name, arguments: { role, ...tc.arguments } });
          const texte = resp?.content?.[0]?.text ?? JSON.stringify(resp);
          messages.push({ role: 'tool', tool_call_id: tc.id, content: texte });
        }
        continue;
      }
      const brut = msg.content || '';
      const debut = brut.indexOf('{');
      const fin = brut.lastIndexOf('}');
      if (debut === -1 || fin === -1) throw new Error(`Réponse LLM non parsable : ${brut}`);
      const parsed = JSON.parse(brut.slice(debut, fin + 1));
      return { ok: true, ...parsed, etapes: step + 1 };
    }
    throw new Error(`Chaîne LLM interrompue après ${maxSteps} étapes (pas de réponse finale)`);
  }
  return { run };
}

// --- Adaptateur handleRpc MCP -> appel (méthode, params) ---
export function mcpCaller(handleRpc) {
  let nextId = 1;
  return async (method, params = {}) => {
    const resp = await handleRpc({ jsonrpc: '2.0', id: nextId++, method, params });
    if (resp.error) throw new Error(`MCP ${method}: ${resp.error.message}`);
    return resp.result;
  };
}
