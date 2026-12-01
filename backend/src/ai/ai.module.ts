import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { LlmAdapter } from './adapters/llm.adapter.js';
import { NlpService } from './services/nlp.service.js';
import { AiSearchThrottlerGuard, AiThrottlerModule } from './ai-throttler.module.js';
import { AiController } from './ai.controller.js';

@Module({
  imports: [ConfigModule, AiThrottlerModule],
  controllers: [AiController],
  providers: [LlmAdapter, NlpService, AiSearchThrottlerGuard],
  exports: [NlpService],
})
export class AiModule {}
