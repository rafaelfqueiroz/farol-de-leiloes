// TS-07: no LLM provider is called. `fetch` is stubbed (a platform global, TS-03) and the config
// is a Map-backed stand-in of ConfigService, so the spec sees exactly the request each provider
// would get and how each answer or failure is handled.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';

// TS-07 (#101): the Vertex AI SDK is replaced, so no spec signs in to or calls Google. The fake
// records how the client was built and what each generateContent call carried.
const vertex = vi.hoisted(() => ({
  constructed: [] as Array<Record<string, unknown>>,
  generateContent: vi.fn(),
}));
vi.mock('@google/genai', () => ({
  GoogleGenAI: class {
    models = { generateContent: vertex.generateContent };
    constructor(options: Record<string, unknown>) {
      vertex.constructed.push(options);
    }
  },
}));

import { LlmAdapter, type LlmConfig } from './llm.adapter.js';
import type { Env } from '../../config/env.js';

type Deps = ConstructorParameters<typeof LlmAdapter>;

function aAdapter(env: Record<string, string | undefined>) {
  const configService = { get: (key: string) => env[key] } as unknown as Deps[0] &
    ConfigService<Env, true>;
  return new LlmAdapter(configService);
}

const SERVICE_ACCOUNT = {
  type: 'service_account',
  project_id: 'farol-test-project',
  client_email: 'farol@farol-test-project.iam.gserviceaccount.com',
  private_key: '-----BEGIN PRIVATE KEY-----\nnot-a-real-key\n-----END PRIVATE KEY-----\n',
};
const SERVICE_ACCOUNT_B64 = Buffer.from(JSON.stringify(SERVICE_ACCOUNT)).toString('base64');

const ENV = {
  LLM_PROVIDER: 'groq',
  OLLAMA_MODEL: 'llama3',
  OLLAMA_BASE_URL: 'http://ollama.test:11434/v1',
  GROQ_MODEL: 'groq-model',
  GROQ_API_KEY: 'groq-key',
  GEMINI_MODEL: 'gemini-model',
  GOOGLE_API_KEY: 'google-key',
  OPENAI_MODEL: 'openai-model',
  OPENAI_API_KEY: 'openai-key',
  ANTHROPIC_MODEL: 'claude-model',
  ANTHROPIC_API_KEY: 'anthropic-key',
  VERTEX_PROJECT_ID: 'farol-test-project',
  VERTEX_LOCATION: 'us',
  VERTEX_SEARCH_MODEL: 'gemini-test-model',
  VERTEX_SERVICE_ACCOUNT_KEY: SERVICE_ACCOUNT_B64,
};

const fetchStub = vi.fn();

beforeEach(() => {
  vi.stubGlobal('fetch', fetchStub);
});

afterEach(() => {
  fetchStub.mockReset();
  vertex.generateContent.mockReset();
  vertex.constructed.length = 0;
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

/** The URL and the parsed request of the first call to the stubbed fetch. */
function sentRequest() {
  const [url, init] = fetchStub.mock.calls[0] as [string, RequestInit];
  return {
    url,
    headers: init.headers as Record<string, string>,
    body: JSON.parse(init.body as string) as Record<string, unknown>,
    method: init.method,
  };
}

describe('LlmAdapter.getConfig', () => {
  it.each([
    ['ollama', { model: 'llama3', baseUrl: 'http://ollama.test:11434/v1', apiKey: undefined }],
    [
      'groq',
      { model: 'groq-model', baseUrl: 'https://api.groq.com/openai/v1', apiKey: 'groq-key' },
    ],
    [
      'gemini',
      {
        model: 'gemini-model',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        apiKey: 'google-key',
      },
    ],
    [
      'openai',
      { model: 'openai-model', baseUrl: 'https://api.openai.com/v1', apiKey: 'openai-key' },
    ],
    [
      'anthropic',
      { model: 'claude-model', baseUrl: 'https://api.anthropic.com/v1', apiKey: 'anthropic-key' },
    ],
  ])('selects the %s settings for LLM_PROVIDER=%s', (provider, expected) => {
    const config = aAdapter({ ...ENV, LLM_PROVIDER: provider }).getConfig();

    expect(config).toEqual({ provider, ...expected });
  });
});

describe('LlmAdapter.getConfig for vertex', () => {
  it('carries the project, the location, the search model and the key, and no URL or API key', () => {
    expect(aAdapter({ ...ENV, LLM_PROVIDER: 'vertex' }).getConfig()).toEqual({
      provider: 'vertex',
      model: 'gemini-test-model',
      project: 'farol-test-project',
      location: 'us',
      serviceAccountKey: SERVICE_ACCOUNT_B64,
    });
  });
});

describe('LlmAdapter.validateConfig', () => {
  const base: LlmConfig = { provider: 'openai', model: 'm', baseUrl: 'https://x.test' };
  const adapter = aAdapter(ENV);

  it('needs no key for a local Ollama', () => {
    expect(adapter.validateConfig({ ...base, provider: 'ollama' })).toEqual({ valid: true });
  });

  it('accepts a cloud provider with a key', () => {
    expect(adapter.validateConfig({ ...base, apiKey: 'k' })).toEqual({ valid: true });
  });

  it.each([
    ['groq', 'GROQ_API_KEY'],
    ['gemini', 'GOOGLE_API_KEY'],
    ['openai', 'OPENAI_API_KEY'],
    ['anthropic', 'ANTHROPIC_API_KEY'],
  ] as const)('names the variable to set when the %s key is missing', (provider, variable) => {
    expect(adapter.validateConfig({ ...base, provider })).toEqual({
      valid: false,
      error: `Missing API key for ${provider}. Set ${variable} in environment`,
    });
  });
});

describe('LlmAdapter.chat with an OpenAI-compatible provider', () => {
  it('posts the system and user messages with the bearer key and returns the first choice', async () => {
    fetchStub.mockResolvedValue(jsonResponse({ choices: [{ message: { content: 'answer' } }] }));

    await expect(aAdapter(ENV).chat('be brief', 'hello')).resolves.toBe('answer');

    const sent = sentRequest();
    expect(sent.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(sent.method).toBe('POST');
    expect(sent.headers).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer groq-key',
    });
    expect(sent.body).toEqual({
      model: 'groq-model',
      max_tokens: 256,
      temperature: 0,
      messages: [
        { role: 'system', content: 'be brief' },
        { role: 'user', content: 'hello' },
      ],
    });
  });

  it('sends no Authorization header to a local Ollama', async () => {
    fetchStub.mockResolvedValue(jsonResponse({ choices: [{ message: { content: 'ok' } }] }));

    await aAdapter({ ...ENV, LLM_PROVIDER: 'ollama' }).chat('s', 'u');

    expect(sentRequest().url).toBe('http://ollama.test:11434/v1/chat/completions');
    expect(sentRequest().headers).toEqual({ 'Content-Type': 'application/json' });
  });

  it('answers an empty string when the provider returns no choices', async () => {
    fetchStub.mockResolvedValue(jsonResponse({ choices: [] }));
    await expect(aAdapter(ENV).chat('s', 'u')).resolves.toBe('');
  });

  it('fails with the status and body when the provider answers an error', async () => {
    fetchStub.mockResolvedValue(new Response('rate limited', { status: 429 }));
    await expect(aAdapter(ENV).chat('s', 'u')).rejects.toThrow('LLM API error (429): rate limited');
  });

  it('fails before any request when the provider key is missing', async () => {
    await expect(
      aAdapter({ ...ENV, OPENAI_API_KEY: '', LLM_PROVIDER: 'openai' }).chat('s', 'u'),
    ).rejects.toThrow('Missing API key for openai. Set OPENAI_API_KEY in environment');
    expect(fetchStub).not.toHaveBeenCalled();
  });
});

describe('LlmAdapter.chat with Anthropic', () => {
  const anthropic = { ...ENV, LLM_PROVIDER: 'anthropic' };

  it('posts to /messages with the version header and returns the first text block', async () => {
    fetchStub.mockResolvedValue(
      jsonResponse({
        content: [
          { type: 'tool_use' },
          { type: 'text', text: 'first' },
          { type: 'text', text: 'second' },
        ],
      }),
    );

    await expect(aAdapter(anthropic).chat('be brief', 'hello')).resolves.toBe('first');

    const sent = sentRequest();
    expect(sent.url).toBe('https://api.anthropic.com/v1/messages');
    expect(sent.headers).toEqual({
      'Content-Type': 'application/json',
      'x-api-key': 'anthropic-key',
      'anthropic-version': '2023-06-01',
    });
    expect(sent.body).toEqual({
      model: 'claude-model',
      max_tokens: 256,
      system: 'be brief',
      messages: [{ role: 'user', content: 'hello' }],
    });
  });

  it('answers an empty string when there is no text block', async () => {
    fetchStub.mockResolvedValue(jsonResponse({ content: [{ type: 'tool_use' }] }));
    await expect(aAdapter(anthropic).chat('s', 'u')).resolves.toBe('');
  });

  it('answers an empty string for a text block without text', async () => {
    fetchStub.mockResolvedValue(jsonResponse({ content: [{ type: 'text' }] }));
    await expect(aAdapter(anthropic).chat('s', 'u')).resolves.toBe('');
  });

  it('fails with the status and body when Anthropic answers an error', async () => {
    fetchStub.mockResolvedValue(new Response('overloaded', { status: 529 }));
    await expect(aAdapter(anthropic).chat('s', 'u')).rejects.toThrow(
      'Anthropic API error (529): overloaded',
    );
  });
});

describe('LlmAdapter.chat with Gemini on Vertex AI (#101)', () => {
  const vertexEnv = { ...ENV, LLM_PROVIDER: 'vertex' };

  it('signs in with the service account held in memory, on the configured project and location', async () => {
    vertex.generateContent.mockResolvedValue({ text: 'answer' });

    await aAdapter(vertexEnv).chat('be brief', 'hello');

    expect(vertex.constructed).toEqual([
      {
        enterprise: true,
        project: 'farol-test-project',
        location: 'us',
        // A stalled Google must not hold a request and a socket open for ever.
        httpOptions: { timeout: 15_000 },
        googleAuthOptions: {
          credentials: SERVICE_ACCOUNT,
          scopes: ['https://www.googleapis.com/auth/cloud-platform'],
        },
      },
    ]);
  });

  it('sends the system prompt and the message to the search model and returns the text', async () => {
    vertex.generateContent.mockResolvedValue({ text: '{"state":"RN"}' });

    await expect(aAdapter(vertexEnv).chat('be brief', 'hello')).resolves.toBe('{"state":"RN"}');

    expect(vertex.generateContent).toHaveBeenCalledTimes(1);
    expect(vertex.generateContent).toHaveBeenCalledWith({
      model: 'gemini-test-model',
      contents: 'hello',
      config: { systemInstruction: 'be brief', temperature: 0, maxOutputTokens: 1024 },
    });
  });

  it('never calls the HTTP providers', async () => {
    vertex.generateContent.mockResolvedValue({ text: 'answer' });
    await aAdapter(vertexEnv).chat('s', 'u');
    expect(fetchStub).not.toHaveBeenCalled();
  });

  it('builds the client once and reuses it', async () => {
    vertex.generateContent.mockResolvedValue({ text: 'answer' });
    const adapter = aAdapter(vertexEnv);

    await adapter.chat('s', 'one');
    await adapter.chat('s', 'two');

    expect(vertex.constructed).toHaveLength(1);
    expect(vertex.generateContent).toHaveBeenCalledTimes(2);
  });

  it('answers an empty string when the model returns no text (blocked or cut short)', async () => {
    vertex.generateContent.mockResolvedValue({ text: undefined });
    await expect(aAdapter(vertexEnv).chat('s', 'u')).resolves.toBe('');
  });

  it('fails with the status only: the SDK message may quote the prompt (SC-15, SC-22)', async () => {
    vertex.generateContent.mockRejectedValue(
      Object.assign(new Error('400 {"error":"the user said: casa de Maria Silva"}'), {
        status: 429,
      }),
    );
    const failure = await aAdapter(vertexEnv)
      .chat('s', 'casa de Maria Silva')
      .catch((error: Error) => error);

    expect(failure).toBeInstanceOf(Error);
    expect((failure as Error).message).toBe('Vertex AI error (429)');
  });

  it('logs the status of a failure so an operator can read it, and nothing of the request (SC-15)', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    vertex.generateContent.mockRejectedValue(
      Object.assign(new Error('quoted: casa de Maria Silva'), { status: 403 }),
    );

    await aAdapter(vertexEnv)
      .chat('instruction', 'casa de Maria Silva')
      .catch(() => undefined);

    expect(logged).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith('Vertex AI request failed (403)');
    logged.mockRestore();
  });

  it('warns once at start-up, naming the variable, when the provider is not set up (the AI search then fails closed)', () => {
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

    aAdapter({ ...vertexEnv, VERTEX_PROJECT_ID: undefined }).onModuleInit();

    expect(warned).toHaveBeenCalledTimes(1);
    expect(warned).toHaveBeenCalledWith(
      'AI search is not set up: Missing Vertex AI setting. Set VERTEX_PROJECT_ID in environment',
    );
    warned.mockRestore();
  });

  it('is quiet at start-up when the provider is set up', () => {
    const warned = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    aAdapter(vertexEnv).onModuleInit();
    expect(warned).not.toHaveBeenCalled();
    warned.mockRestore();
  });

  it('fails without a status when the SDK error carries none', async () => {
    vertex.generateContent.mockRejectedValue(new Error('connect ECONNRESET with the prompt'));
    await expect(aAdapter(vertexEnv).chat('s', 'u')).rejects.toThrow('Vertex AI error (no status)');
  });

  it.each([
    ['VERTEX_PROJECT_ID', 'VERTEX_PROJECT_ID'],
    ['VERTEX_SERVICE_ACCOUNT_KEY', 'VERTEX_SERVICE_ACCOUNT_KEY'],
  ])('fails before any request when %s is missing', async (variable) => {
    await expect(aAdapter({ ...vertexEnv, [variable]: undefined }).chat('s', 'u')).rejects.toThrow(
      `Missing Vertex AI setting. Set ${variable} in environment`,
    );
    expect(vertex.constructed).toHaveLength(0);
    expect(vertex.generateContent).not.toHaveBeenCalled();
  });

  it('fails before any request when the key is not a service-account key, without echoing it', async () => {
    const adapter = aAdapter({ ...vertexEnv, VERTEX_SERVICE_ACCOUNT_KEY: 'bm90LWpzb24=' });
    const failure = await adapter.chat('s', 'u').catch((error: Error) => error);

    expect((failure as Error).message).toBe(
      'VERTEX_SERVICE_ACCOUNT_KEY is not the base64 of a service-account JSON key',
    );
    expect((failure as Error).message).not.toContain('bm90LWpzb24=');
    expect(vertex.constructed).toHaveLength(0);
  });

  it('is valid with a project and a key', () => {
    const adapter = aAdapter(vertexEnv);
    expect(adapter.validateConfig(adapter.getConfig())).toEqual({ valid: true });
  });
});
