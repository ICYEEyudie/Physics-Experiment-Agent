import type { Model } from '../model-registry/model.ts';
import type { Page } from 'playwright';

export interface CandidateScenario {
  name: string;
  values: Record<string, number>;
}

export interface CandidateAcceptance {
  cases: CandidateScenario[];
  unitChecks: (model: Model) => void;
  browserChecks: (page: Page, host: string, out: string) => Promise<void>;
}
