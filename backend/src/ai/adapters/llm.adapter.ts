import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { GoogleGenAI } from '@google/genai';
import type { Env, LlmProvider } from '../../config/env.js';
import { parseServiceAccountKey } from '../../config/env.js';

/** A provider reached over an OpenAI-compatible or Anthropic HTTP API with an API key (or none). */
export interface HttpLlmConfig {
  provider: Exclude<LlmProvider, 'vertex'>;
  model: string;
  baseUrl: string;
  apiKey?: string;
}

/**
 * #101, SC-30: Gemini on Google Cloud Vertex AI, the only provider production runs. It signs in
 * with a service account (the base64 of its JSON key), never an API key, and `location` is where
 * the model processes the request (`us`, `eu` or a region).
 */
export interface VertexLlmConfig {
  provider: 'vertex';
  model: string;
  project?: string;
  location: string;
  serviceAccountKey?: string;
}

export type LlmConfig = HttpLlmConfig | VertexLlmConfig;

// Room for the answer: a Gemini 3 model counts its thinking tokens in this cap too.
const VERTEX_MAX_OUTPUT_TOKENS = 1024;
// A stalled Google must not hold a request and a socket open for ever; past this the call fails
// like any other Vertex error and the search answers with no filters.
const VERTEX_TIMEOUT_MS = 15_000;

interface OpenAiCompatibleResponse {
  choices: Array<{
    message: {
      content: string;
    };
  }>;
}

interface AnthropicResponse {
  content: Array<{
    type: string;
    text?: string;
  }>;
}

@Injectable()
export class LlmAdapter implements OnModuleInit {
  private readonly logger = new Logger(LlmAdapter.name);

  private vertexClient?: GoogleGenAI;

  constructor(private readonly configService: ConfigService<Env, true>) {}

  /**
   * Production may start before the AI provider is set up (#101). The search then fails closed on
   * every call; this says so once, at start-up, naming the variable and never a value (SC-16).
   */
  onModuleInit(): void {
    const validation = this.validateConfig(this.getConfig());
    if (!validation.valid) this.logger.warn(`AI search is not set up: ${validation.error}`);
  }

  // AR-41: provider, models and the selected provider's key are validated at boot; the defaults
  // live in the schema (src/config/env.schema.ts).
  getConfig(): LlmConfig {
    return this.getProviderConfigs()[this.configService.get('LLM_PROVIDER', { infer: true })];
  }

  private getProviderConfigs(): Record<LlmProvider, LlmConfig> {
    const get = <K extends keyof Env>(key: K): Env[K] =>
      this.configService.get(key, { infer: true });
    return {
      ollama: {
        provider: 'ollama',
        model: get('OLLAMA_MODEL'),
        baseUrl: get('OLLAMA_BASE_URL'),
      },
      groq: {
        provider: 'groq',
        model: get('GROQ_MODEL'),
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKey: get('GROQ_API_KEY'),
      },
      gemini: {
        provider: 'gemini',
        model: get('GEMINI_MODEL'),
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        apiKey: get('GOOGLE_API_KEY'),
      },
      openai: {
        provider: 'openai',
        model: get('OPENAI_MODEL'),
        baseUrl: 'https://api.openai.com/v1',
        apiKey: get('OPENAI_API_KEY'),
      },
      anthropic: {
        provider: 'anthropic',
        model: get('ANTHROPIC_MODEL'),
        baseUrl: 'https://api.anthropic.com/v1',
        apiKey: get('ANTHROPIC_API_KEY'),
      },
      vertex: {
        provider: 'vertex',
        model: get('VERTEX_SEARCH_MODEL'),
        project: get('VERTEX_PROJECT_ID'),
        location: get('VERTEX_LOCATION'),
        serviceAccountKey: get('VERTEX_SERVICE_ACCOUNT_KEY'),
      },
    };
  }

  validateConfig(config: LlmConfig): { valid: boolean; error?: string } {
    // Ollama doesn't need API key
    if (config.provider === 'ollama') {
      return { valid: true };
    }

    if (config.provider === 'vertex') {
      if (!config.project) return missingVertexSetting('VERTEX_PROJECT_ID');
      if (!config.serviceAccountKey) return missingVertexSetting('VERTEX_SERVICE_ACCOUNT_KEY');
      if (!parseServiceAccountKey(config.serviceAccountKey)) {
        // SC-16: names the variable, never its value.
        return {
          valid: false,
          error: 'VERTEX_SERVICE_ACCOUNT_KEY is not the base64 of a service-account JSON key',
        };
      }
      return { valid: true };
    }

    // Cloud providers need API key
    if (!config.apiKey) {
      const envVarName: Record<Exclude<LlmProvider, 'vertex'>, string> = {
        ollama: 'N/A',
        groq: 'GROQ_API_KEY',
        gemini: 'GOOGLE_API_KEY',
        openai: 'OPENAI_API_KEY',
        anthropic: 'ANTHROPIC_API_KEY',
      };

      return {
        valid: false,
        error: `Missing API key for ${config.provider}. Set ${envVarName[config.provider]} in environment`,
      };
    }

    return { valid: true };
  }

  async chat(systemPrompt: string, userMessage: string): Promise<string> {
    const config = this.getConfig();

    const validation = this.validateConfig(config);
    if (!validation.valid) {
      throw new Error(validation.error);
    }

    this.logger.log(`Using LLM provider: ${config.provider} (model: ${config.model})`);

    if (config.provider === 'vertex') {
      return this.callVertexApi(config, systemPrompt, userMessage);
    }

    if (config.provider === 'anthropic') {
      return this.callAnthropicApi(config, systemPrompt, userMessage);
    }

    return this.callOpenAiCompatibleApi(config, systemPrompt, userMessage);
  }

  /**
   * Gemini on Vertex AI through Google's SDK. The service-account key is parsed in memory and
   * handed to the SDK as credentials, so no file is written and no ambient credential is used. A
   * failure carries the HTTP status only: the SDK's message may quote the request, which holds the
   * user's text (SC-15, SC-22).
   */
  private async callVertexApi(
    config: VertexLlmConfig,
    systemPrompt: string,
    userMessage: string,
  ): Promise<string> {
    try {
      const { models: gemini } = this.vertexClientFor(config);
      const response = await gemini.generateContent({
        model: config.model,
        contents: userMessage,
        config: {
          systemInstruction: systemPrompt,
          temperature: 0,
          maxOutputTokens: VERTEX_MAX_OUTPUT_TOKENS,
        },
      });
      return response.text ?? '';
    } catch (error) {
      const status = (error as { status?: unknown } | null)?.status;
      const shown = typeof status === 'number' ? status : 'no status';
      this.logger.error(`Vertex AI request failed (${shown})`);
      throw new Error(`Vertex AI error (${shown})`);
    }
  }

  /** One client for the process: it holds the signed-in credentials and their token cache. */
  private vertexClientFor(config: VertexLlmConfig): GoogleGenAI {
    if (!this.vertexClient) {
      // validateConfig ran first, so the key parses; the check keeps the type honest.
      const credentials = parseServiceAccountKey(config.serviceAccountKey ?? '');
      if (!credentials) throw new Error('Vertex AI credentials are not configured');
      this.vertexClient = new GoogleGenAI({
        enterprise: true,
        project: config.project,
        location: config.location,
        httpOptions: { timeout: VERTEX_TIMEOUT_MS },
        googleAuthOptions: {
          credentials,
          scopes: ['https://www.googleapis.com/auth/cloud-platform'],
        },
      });
    }
    return this.vertexClient;
  }

  private async callOpenAiCompatibleApi(
    config: HttpLlmConfig,
    systemPrompt: string,
    userMessage: string,
  ): Promise<string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };

    if (config.apiKey) {
      headers['Authorization'] = `Bearer ${config.apiKey}`;
    }

    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: config.model,
        max_tokens: 256,
        temperature: 0,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userMessage },
        ],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`LLM API error (${response.status}): ${errorText}`);
    }

    const data: OpenAiCompatibleResponse = await response.json();
    return data.choices[0]?.message?.content || '';
  }

  private async callAnthropicApi(
    config: HttpLlmConfig,
    systemPrompt: string,
    userMessage: string,
  ): Promise<string> {
    const response = await fetch(`${config.baseUrl}/messages`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey || '',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: 256,
        system: systemPrompt,
        messages: [{ role: 'user', content: userMessage }],
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Anthropic API error (${response.status}): ${errorText}`);
    }

    const data: AnthropicResponse = await response.json();
    const textContent = data.content.find((block) => block.type === 'text');
    return textContent?.text || '';
  }
}

function missingVertexSetting(variable: string): { valid: false; error: string } {
  return { valid: false, error: `Missing Vertex AI setting. Set ${variable} in environment` };
}
