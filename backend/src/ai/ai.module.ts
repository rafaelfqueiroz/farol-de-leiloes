import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import businessConfig from '../config/business.config.js';
import { LlmAdapter } from './adapters/llm.adapter.js';
import { NlpService } from './services/nlp.service.js';
import { AiSearchThrottlerGuard, AiThrottlerModule } from './ai-throttler.module.js';
import { AiController } from './ai.controller.js';

@Module({
  imports: [ConfigModule, ConfigModule.forFeature(businessConfig), AiThrottlerModule],
  controllers: [AiController],
  providers: [LlmAdapter, NlpService, AiSearchThrottlerGuard],
  exports: [NlpService],
})
export class AiModule {}
