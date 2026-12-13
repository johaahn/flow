// Boucle percevoir → raisonner → agir, autonome, sur la démo.
// Usage : OPENAI_API_KEY=sk-... npm run agent:check
// L'assertion finale reste déterministe (Playwright), jamais le jugement du LLM.

import { chromium } from 'playwright';

const GOAL = 'Connecte-toi avec jui@example.com / supersecret et dis-moi le message affiché.';
const BASE_URL = process.env.BASE_URL ?? 'http://localhost:5173';

async function askLlm(messages) {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
    },
    body: JSON.stringify({
      model: process.env.MODEL ?? 'gpt-5',
      messages,
      tools: [
        {
          type: 'function',
          function: {
            name: 'click',
            description: 'Clique sur un élément par son rôle et son nom',
            parameters: {
              type: 'object',
              properties: { role: { type: 'string' }, name: { type: 'string' } },
              required: ['role', 'name'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'fill',
            description: 'Remplit un champ',
            parameters: {
              type: 'object',
              properties: { label: { type: 'string' }, value: { type: 'string' } },
              required: ['label', 'value'],
            },
          },
        },
        {
          type: 'function',
          function: {
            name: 'done',
            description: 'Termine avec la réponse finale',
            parameters: {
              type: 'object',
              properties: { answer: { type: 'string' } },
              required: ['answer'],
            },
          },
        },
      ],
    }),
  });
  return res.json();
}

const browser = await chromium.launch({ headless: false }); // headless: true en CI
const page = await browser.newPage();
await page.goto(BASE_URL);

const messages = [
  {
    role: 'system',
    content: `Tu conduis un navigateur pour atteindre cet objectif : ${GOAL}. À chaque étape, réponds par UN appel d'outil. Le snapshot de la page te montre les éléments disponibles.`,
  },
];

for (let step = 0; step < 10; step++) {
  const snapshot = await page.accessibility.snapshot();
  messages.push({
    role: 'user',
    content: `Snapshot actuel :\n${JSON.stringify(snapshot).slice(0, 4000)}`,
  });
  const reply = await askLlm(messages);
  const call = reply.choices[0].message.tool_calls?.[0];
  if (!call) {
    console.log('Réponse du modèle :', reply.choices[0].message.content);
    break;
  }
  const args = JSON.parse(call.function.arguments);
  if (call.function.name === 'done') {
    console.log('✅ Objectif :', args.answer);
    break;
  }
  if (call.function.name === 'fill') await page.getByLabel(args.label).fill(args.value);
  if (call.function.name === 'click') await page.getByRole(args.role, { name: args.name }).click();
  messages.push({ role: 'assistant', content: null, tool_calls: [call] });
}

// Vérification déterministe : ne JAMAIS faire confiance qu'au jugement du LLM.
const status = await page.getByRole('status').textContent();
console.log('Statut réel de la page :', status);
await browser.close();
