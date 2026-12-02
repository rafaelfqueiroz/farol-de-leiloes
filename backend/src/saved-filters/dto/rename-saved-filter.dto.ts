import { SavedFilterName } from './create-saved-filter.dto.js';

/** BR-007-11: the rename takes the name and nothing else; the criteria never change. */
export class RenameSavedFilterDto {
  @SavedFilterName()
  name!: string;
}
