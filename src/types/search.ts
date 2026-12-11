export interface PublicRecord {
  id: string;
  name: string;
  serialNumber: string;
  gpWardName: string;
}

export interface SearchApiResponse {
  results: PublicRecord[];
  totalMatches: number;
  truncated: boolean;
  queryMode: 'name' | 'mobile';
}

export interface SearchApiError {
  error: string;
  message: string;
}

export type SearchStatus =
  | 'idle'
  | 'loading'
  | 'success'
  | 'empty'
  | 'validation_error'
  | 'error';
