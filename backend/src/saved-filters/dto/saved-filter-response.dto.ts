// AR-36: a saved filter leaves the API through this class, each field copied explicitly.
import { ApiProperty } from '@nestjs/swagger';
import { SavedFilter } from '../interfaces/saved-filter.interface.js';
import { FilterDataResponseDto } from './filter-data.dto.js';

export class SavedFilterResponseDto {
  @ApiProperty({ type: String })
  _id: string;

  @ApiProperty({ type: String })
  name: string;

  @ApiProperty({ type: () => FilterDataResponseDto })
  filters: FilterDataResponseDto;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt: Date;

  @ApiProperty({
    type: Boolean,
    description: 'SPEC-008 BR-008-14: alerts are off when a filter is saved',
  })
  alertsEnabled: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When the alerts were last turned on; null while they are off',
  })
  alertsEnabledAt: Date | null;

  constructor(savedFilter: SavedFilter) {
    this._id = savedFilter._id;
    this.name = savedFilter.name;
    this.filters = new FilterDataResponseDto(savedFilter.filters);
    this.createdAt = savedFilter.createdAt;
    this.alertsEnabled = savedFilter.alertsEnabled;
    this.alertsEnabledAt = savedFilter.alertsEnabledAt;
  }
}
