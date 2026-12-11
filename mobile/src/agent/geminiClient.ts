import { redactSecrets } from '../security/redaction';

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters: {
    type: 'OBJECT';
    properties: Record<
      string,
      {
        type: 'STRING' | 'BOOLEAN' | 'INTEGER';
        description: string;
      }
    >;
    required?: string[];
  };
}

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: {
    name: string;
    args?: Record<string, unknown>;
  };
  functionResponse?: {
    name: string;
    response: Record<string, unknown>;
  };
}

export interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

interface GeminiApiResponse {
  candidates?: Array<{
    content?: GeminiContent;
    finishReason?: string;
  }>;
  error?: {
    code?: number;
    message?: string;
    status?: string;
  };
}

const VALID_MODEL_REGEX = /^[a-zA-Z0-9._-]{3,64}$/;

/**
 * Calls the Gemini REST API over HTTPS using x-goog-api-key header (never query params).
 */
export async function callGeminiGenerateContent(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  contents: GeminiContent[];
  functionDeclarations: GeminiFunctionDeclaration[];
  signal?: AbortSignal;
}): Promise<GeminiContent> {
  const apiKey = params.apiKey.trim();
  if (!apiKey) {
    throw new Error('Gemini API key is missing. Add your key in the Security Vault tab.');
  }
  const model = params.model.trim();
  if (!VALID_MODEL_REGEX.test(model)) {
    throw new Error('Invalid Gemini model identifier.');
  }

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [{ text: params.systemPrompt }],
      },
      contents: params.contents,
      tools: [
        {
          functionDeclarations: params.functionDeclarations,
        },
      ],
      generationConfig: {
        temperature: 0.2,
      },
    }),
    signal: params.signal,
  });

  const data = (await response.json()) as GeminiApiResponse;
  if (!response.ok || data.error) {
    const rawMsg = data.error?.message || `Gemini API returned HTTP ${response.status}`;
    throw new Error(redactSecrets(rawMsg));
  }

  const candidate = data.candidates?.[0];
  if (!candidate?.content?.parts?.length) {
    throw new Error(
      `Gemini returned no response content (finishReason=${candidate?.finishReason ?? 'unknown'}).`
    );
  }

  return {
    role: 'model',
    parts: candidate.content.parts,
  };
}

/**
 * Verifies a Gemini API key by querying the models list endpoint over HTTPS.
 */
export async function verifyGeminiApiKey(
  apiKey: string
): Promise<{ ok: boolean; modelCount: number; error?: string }> {
  const trimmed = apiKey.trim();
  if (!trimmed) {
    return { ok: false, modelCount: 0, error: 'Gemini API key is empty.' };
  }
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=10', {
      headers: { 'x-goog-api-key': trimmed },
    });
    const data = (await res.json().catch(() => ({}))) as {
      models?: unknown[];
      error?: { message?: string };
    };
    if (!res.ok || data.error) {
      return {
        ok: false,
        modelCount: 0,
        error: redactSecrets(data.error?.message || `HTTP ${res.status}`),
      };
    }
    return { ok: true, modelCount: data.models?.length ?? 0 };
  } catch (err) {
    return {
      ok: false,
      modelCount: 0,
      error: redactSecrets(err instanceof Error ? err.message : 'Network error'),
    };
  }
}
