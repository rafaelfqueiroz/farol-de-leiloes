import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { FavoritesController } from './favorites.controller.js';
import { FavoritesRepository } from './favorites.repository.js';
import { FavoritesJobReader } from './favorites-job-reader.service.js';
import { FavoritesService } from './favorites.service.js';
import { FavoriteEntity, FavoriteSchema } from './schemas/favorite.schema.js';
import { CommonModule } from '../common/common.module.js';
import { AuctionsModule } from '../auctions/auctions.module.js';
import { FavoritesPersonalData } from './favorites.personal-data.js';
import { PersonalDataRegistryModule } from '../privacy/registry/personal-data-registry.module.js';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: FavoriteEntity.name, schema: FavoriteSchema }]),
    AuctionsModule,
    CommonModule, // AR-24: the injected clock
    PersonalDataRegistryModule, // SPEC-010: registered for export and purge
  ],
  controllers: [FavoritesController],
  providers: [FavoritesService, FavoritesRepository, FavoritesPersonalData, FavoritesJobReader],
  exports: [FavoritesJobReader], // SPEC-008: the digest's read, for jobs only (AR-09, AR-12)
})
export class FavoritesModule {}
